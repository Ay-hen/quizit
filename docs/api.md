# API reference (milestones 3a, 3b and 3c)

Base path: `/api`. All errors share one shape:

    { "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [...] } }

Authentication: send `Authorization: Bearer <accessToken>`. The access token lives
15 minutes. The refresh token is an httpOnly cookie (`qcm_refresh`, path `/api/auth`)
that is rotated on every refresh.

## Auth

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/auth/register` | `email`, `password` (8+ chars), `name`, `preferredLocale?` | 202 `{ email, expiresInSeconds, resendAfterSeconds }`. Creates an unverified account and emails a 6-digit code. **No session is opened.** Same answer for new, pending and already-registered addresses |
| POST | `/auth/verify-email` | `email`, `code` | 200 `{ accessToken, user }` + cookie (activates the account). Wrong, expired, used or locked code, or unknown email: the same 400 `INVALID_OTP` |
| POST | `/auth/resend-verification` | `email` | 202, same shape as register. A new code replaces the old one; calls inside the cooldown are ignored |
| POST | `/auth/login` | `email`, `password` | 200 `{ accessToken, user }` + cookie. Correct password on an unverified account: 403 `EMAIL_NOT_VERIFIED` (and a new code is sent) |
| POST | `/auth/demo` | none | 200 `{ accessToken, user }`: a fresh throwaway demo account per visitor (deleted after 24h; profile and reports are read-only) |
| POST | `/auth/refresh` | none (cookie) | 200 `{ accessToken, user }` + new cookie |
| POST | `/auth/logout` | none (cookie) | 204 |
| POST | `/auth/forgot-password` | `email` | 202 `{ email, expiresInSeconds, resendAfterSeconds }`, always the same answer. Calling it again resends |
| POST | `/auth/verify-reset-otp` | `email`, `code` | 200 `{ resetToken, expiresInSeconds }` or 400 `INVALID_OTP`. The code is consumed |
| POST | `/auth/reset-password` | `resetToken` as `token`, `password` | 204. Signs out all sessions (refresh tokens revoked; access tokens last at most `ACCESS_TOKEN_TTL_MINUTES`), invalidates pending codes |

### One-time codes

- 6 digits from the OS CSPRNG, stored only as an HMAC (keyed with `OTP_HMAC_SECRET` or a key derived from `JWT_ACCESS_SECRET`), bound to user and purpose.
- Valid `OTP_TTL_MINUTES` (default 5), `OTP_MAX_ATTEMPTS` wrong guesses (default 5), then the code is locked.
- One live code per user and purpose: issuing a new one invalidates the previous one (partial unique index). A code works once.
- `OTP_RESEND_COOLDOWN_SECONDS` (60) between codes and `OTP_MAX_SENDS_PER_HOUR` (5) per user and purpose; requests beyond that are silently not sent so responses never reveal whether an address exists.
- IP and per-email rate limits on send and verify endpoints (429 `RATE_LIMITED`); the login/register limiter stays at 20 per 15 minutes per IP.
- Email goes through `EMAIL_PROVIDER` (`console` in development only, `smtp`, or `resend`); the code is never logged outside the development `console` provider.

## Users

| Method | Path | Notes |
|---|---|---|
| GET | `/users/me` | current user |
| PATCH | `/users/me` | any of `name`, `avatarUrl` (https), `preferredLocale`, `theme`, `dailyGoal`; unknown fields are rejected; demo account is read-only |

## Categories (public; send a token to get `progress`)

| Method | Path | Notes |
|---|---|---|
| GET | `/categories?locale=fr` | list with question counts and difficulty distribution |
| GET | `/categories/:idOrSlug?locale=fr` | subcategories and exams |
| GET | `/categories/:idOrSlug/exams?locale=fr` | exam templates with `availableQuestions` |

## Questions (token required)

Responses never contain correct answers or explanations. Those only come from exam results.

| Method | Path | Notes |
|---|---|---|
| GET | `/questions` | filters: `q`, `category`, `subcategory` (needs `category`), `difficulty`, `tag`, `locale`, `page`, `pageSize` (max 50) |
| GET | `/questions/:idOrCode?locale=fr` | one question, by id or code such as `JAVA-001` |
| POST | `/questions/:idOrCode/report` | `reason` (`WRONG_ANSWER`, `TYPO`, `UNCLEAR`, `DUPLICATE`, `OTHER`), `comment?` |

## Exams (token required)

An exam is an *attempt*: the server draws the questions, stores them with their shuffled
option order, and grades everything itself. The client never sends scores or correctness.

| Method | Path | Notes |
|---|---|---|
| POST | `/exams/generate` | creates an attempt, returns the same payload as `GET /exams/:id` plus `warnings` |
| GET | `/exams/:id` | resume a running attempt (409 `ATTEMPT_CLOSED` once submitted) |
| PUT | `/exams/:id/answers/:questionId` | body `{ "optionId": "<uuid>" }` (or `null` to clear, after-submission mode only) |
| POST | `/exams/:id/submit` | optional body `{ "timezone": "Africa/Casablanca" }`; grades the attempt and returns the results plus `newAchievements`; safe to call twice (achievements are only returned the first time) |
| GET | `/exams/:id/results` | review with correct answers and explanations; 409 until submitted |
| GET | `/exams/history` | `status` (`SUBMITTED` default or `IN_PROGRESS`), `locale`, `page`, `pageSize` |

### `POST /exams/generate`

| Field | Notes |
|---|---|
| `examSlug` | use an exam template (for example `dev-java`); not combinable with `category` |
| `category`, `subcategory` | filters; `subcategory` needs `category`. Leave all filters out for the whole bank (daily challenge: `questionCount: 10`) |
| `difficulty` | `easy`, `medium`, `hard` |
| `questionCount` | 1 to 200; required unless `examSlug` is given (then it defaults to the template's count) |
| `locale` | `fr` (default) or `en` |
| `mode` | `PRACTICE` (default) or `EXAM` |
| `correctionMode` | `IMMEDIATE` or `AFTER_SUBMISSION`; defaults to `IMMEDIATE` for practice and `AFTER_SUBMISSION` for exam |
| `randomOrder` | default `true`: shuffled questions and options. `false`: questions by code, options in original order |
| `timeLimitMinutes` | optional, 1 to 300; enforced by the server |

Question selection: questions you have never answered come first, in random order. If more are
needed, the least recently answered ones fill the rest. A question never appears twice in one exam.
If fewer questions exist than requested you get what is available and a `FEWER_QUESTIONS_AVAILABLE` warning.

### Correction modes

- `IMMEDIATE`: the answer response contains `correct`, `correctOptionId` and `explanation`. The answer is then locked (409 `ANSWER_LOCKED`).
- `AFTER_SUBMISSION`: answers can be changed or cleared, and nothing is revealed until `submit`.

### Scoring

`score = correct / total x 20`, rounded to 2 decimals. Unanswered questions count as wrong.
Levels: 18-20 `excellent`, 16-17.99 `very_good`, 14-15.99 `good`, 10-13.99 `needs_improvement`, below 10 `keep_practicing`.

### Errors you will meet

`NO_QUESTIONS_AVAILABLE` (422), `EXAM_NOT_FOUND` (404), `ATTEMPT_NOT_FOUND` (404, also for other users' attempts),
`ATTEMPT_CLOSED` (409), `TIME_EXPIRED` (409), `QUESTION_NOT_IN_EXAM` (404), `INVALID_OPTION` (400),
`ANSWER_LOCKED` (409), `ATTEMPT_NOT_SUBMITTED` (409).

## Progress (token required)

Day boundaries (streak, daily goal, charts) use the `timezone` query parameter, default `Africa/Casablanca`.
Only graded answers count: in after-submission mode that means once the exam is submitted.

| Method | Path | Notes |
|---|---|---|
| GET | `/progress` | dashboard numbers: totals, success rate, average score, study time, streak (`current`, `longest`), daily goal, recent exams, `continueLearning` (running attempt), mistakes and bookmarks counts |
| GET | `/progress/statistics?days=7\|30\|90` | one entry per day (zero-filled), correct vs incorrect, performance by category, exam scores over time |
| GET | `/progress/weak-topics?minAnswers=3&limit=5` | subcategories ranked weakest first; `weak` is true below 70% success; each has category and subcategory slugs to start a practice session. Also returns `mastery`: the mastery-based weakness report (see below) |
| GET | `/progress/revision` | what there is to revise: mistakes, never-seen questions, not reviewed for 14 days, top weak topics. Also returns `dueTopics`, `dueTopicsCount` and `adaptiveSession` |
| GET | `/progress/mastery?level=&category=&locale=` | mastery per category, subcategory and topic (`level` = `category`, `subcategory` or `topic` to get one list) |
| GET | `/progress/learning-profile?locale=` | overall mastery and the personalised weakness report |
| GET | `/progress/recommendations?count=10&locale=&category=&subcategory=&excludeIds=` | Smart Feed / "Pour vous": read-only preview of the next questions, each with a `reason` |
| GET | `/progress/learning-analytics?days=7\|30\|90&locale=&timezone=` | mastery by subject, strongest and weakest topics, improvement over time, accuracy by difficulty, questions per day, topics to revise, consistency, and actionable `recommendations` |

### Adaptive learning

Full design: `docs/learning-engine.md`. Mastery values are 0-100. `status` is `insufficient_data`,
`weak`, `developing`, `strong` or `mastered`; a topic with too few answers is never reported weak.

`GET /progress/recommendations` items:

    { "question": { ...same safe shape as /questions... },
      "bucket": "weak" | "spaced" | "unseen" | "explore",
      "reason": { "code": "struggle_topic", "text": "Recommended because you frequently struggle with joins.", "params": {...} },
      "source": "original" | "past_exam", "examYear": null,
      "score": { "priority": 0.62, "factors": { "weakness", "revision", "novelty", "relevance" }, "difficultyFit": 1 } }

Responses never contain correct answers or explanations. `excludeIds` (comma separated) lets an infinite
feed skip questions it already shows. To answer the questions, start an adaptive session.

### `POST /exams/generate?strategy=adaptive`

Creates a normal attempt whose questions are chosen by the learning engine. Everything after that (answering,
both correction modes, submit, results, history) is the existing exam flow.

| Field | Notes |
|---|---|
| `questionCount` | 1 to 200, default 25. Presets: 10, 25, 50, 100 |
| `locale`, `mode`, `correctionMode`, `randomOrder`, `timeLimitMinutes` | as for standard exams. `randomOrder` only shuffles options: the question order is the engine's |
| `category`, `subcategory` | optional focus on one subject |

The response is the same as a standard generate, plus `adaptive.mix` (`requested` and `actual` number of weak /
spaced / unseen / explore questions) and, on each question, `recommendation` (`bucket`, `reason`, `source`).
`recommendation` is also returned when the attempt is resumed with `GET /exams/:id`.

`PUT /exams/:id/answers/:questionId` accepts an optional `timeSpentSeconds` (used only in immediate mode).

## Bookmarks (token required)

A question is identified by its id or its code (`JAVA-001`).

| Method | Path | Notes |
|---|---|---|
| GET | `/bookmarks` | paginated, newest first; filters `category`, `subcategory`, `locale`. Same safe shape as the question bank (no answers) |
| POST | `/bookmarks` | `{ "questionId": "JAVA-001" }`; idempotent; max 1000 per user |
| DELETE | `/bookmarks/:idOrCode` | 204 |

## Mistakes notebook (token required)

A wrong answer puts the question in the notebook; answering it correctly later takes it out.

| Method | Path | Notes |
|---|---|---|
| GET | `/mistakes` | paginated; filters `category`, `subcategory`, `difficulty`, `locale`. Questions come without answers so they can be retried, with `history` (times seen, times correct, last result). Add `reveal=true` to include `reveal.correctOptionId` and `reveal.explanation` |
| POST | `/mistakes/retry` | starts a practice attempt made only of notebook questions. Body (all optional): `questionCount` (default 10), `category`, `subcategory`, `difficulty`, `locale`, `correctionMode`, `randomOrder`, `timeLimitMinutes`. Returns the same payload as `POST /exams/generate`; 422 `NO_QUESTIONS_AVAILABLE` when the notebook is empty |

## Achievements (token required)

| Method | Path | Notes |
|---|---|---|
| GET | `/achievements?locale=fr&timezone=...` | all achievements with `progress` toward `threshold`, `unlocked` and `unlockedAt` |

Achievements unlock when an exam is submitted (`newAchievements` in the submit response).
Metrics: exams completed, questions answered (graded), longest run of correct answers
(last 500 answers), longest study streak in days.

## Stats (public)

| Method | Path | Notes |
|---|---|---|
| GET | `/stats/public` | real counts of questions, categories, subcategories, exams |

## Not built yet

`POST /exams/generate`-style smart revision that mixes mistakes, weak topics, unseen and stale questions
into one session (the `/progress/revision` numbers are ready for it), CSV/JSON import and the admin API.
