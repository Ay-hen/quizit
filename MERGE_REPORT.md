# Merge report

## Inputs
- **Backend ZIP** (`qcm-morocco-adaptive-learning`): full monorepo. `apps/api` complete; `apps/web` is a placeholder (`App.tsx` + `main.tsx` only).
- **Frontend ZIP** (`qcm-morocco-frontend`): the same monorepo with the complete web app (36 source files, Tailwind, React Router, TanStack Query), plus an *older* copy of `apps/api`.

## Merge decisions
| Area | Decision | Why |
|---|---|---|
| `apps/api` | Taken from the **backend ZIP** | It is a superset: extra question banks (algorithms/data-structures, dev/oop, dev/programming-fundamentals, dev/javascript-typescript, a `math/` folder, networks/fundamentals, networks/http-https) and an `exam-relevance.ts` with 4 more topic weights. The frontend ZIP's `dns-dhcp.json` / `tcp-ip-osi.json` differ only by JSON formatting (same content shape); backend versions kept. All other API files were byte-identical. |
| `apps/web` | Taken from the **frontend ZIP**, replacing the placeholder | The placeholder is a strict subset; nothing of it was lost. |
| `package-lock.json` | From the **frontend ZIP** | Includes the web dependencies; API dependency entries are identical. |
| `packages/shared`, `docs/`, `docker-compose.yml`, `.env.example`, tsconfig, `.gitignore` | Identical in both | Kept as is. |
| Added | `scripts/setup-env.sh`, README quick start, this report | Generates secrets instead of hardcoding any. |

No existing source file was edited. No endpoint, mock or credential was added.

## Frontend/backend wiring (already correct, verified by reading the code)
- Web base URL `/api` (or `VITE_API_URL`) -> Vite proxy -> API. Same-origin, so cookies work.
- Auth: short-lived access token kept in memory and sent as `Authorization: Bearer`; refresh token in httpOnly cookie `qcm_refresh` (path `/api/auth`, `SameSite=Lax`, `Secure` only in production). Web client refreshes once on 401 and retries.
- CORS: `origin = CLIENT_URL`, `credentials: true`. Matches the dev web origin.

## Endpoint contract check (static: frontend call sites vs backend routes and Zod schemas)
All 30 distinct frontend API calls have a matching backend route, HTTP method and compatible payload/query:

`POST /auth/login|register|demo|refresh|logout|forgot-password|reset-password`, `GET|PATCH /users/me`, `GET /categories`, `GET /categories/:slug`, `GET /stats/public`, `POST /exams/generate` (also `?strategy=adaptive`), `GET /exams/:id`, `PUT /exams/:id/answers/:qid`, `POST /exams/:id/submit`, `GET /exams/:id/results`, `GET /progress`, `/progress/statistics|weak-topics|revision|mastery|learning-profile|learning-analytics|recommendations`, `GET /mistakes`, `POST /mistakes/retry`, `GET|POST /bookmarks`, `DELETE /bookmarks/:id`, `GET /achievements`.

Strict-schema checks that could have caused 400s and do not: Settings `PATCH /users/me` (keys name, avatarUrl, preferredLocale, theme, dailyGoal; empty avatar sent as `null`), `/mistakes/retry` body (no `mode` sent), `/exams/generate` (`kind` stripped before sending), answer body, submit `{}`.

Backend endpoints the web app does not use: `GET /exams/history`, `GET /categories/:slug/exams`, `GET /questions`, `GET /questions/:id`, `POST /questions/:id/report`, `GET /health`. Test them with `docs/requests.http`.
The web **Admin** page is an informational shell: `/api/admin/*` endpoints do not exist in the backend (stated in `docs/api.md`). Not invented.

## What was NOT verified (sandbox limits)
This environment has no network for `npm install` and no Docker daemon, so:
- The API was **not started**, the database was **not connected**, and **no HTTP request was executed**. There are therefore no runtime pass/fail results; the table above is a static contract comparison only.
- Type-checking and unit tests were not run. Only a syntax parse of all 130 `.ts/.tsx` files (web 36, API 94) was done: 0 errors.

## Issues found
1. **No Prisma migrations folder** in either archive. First run needs `db:migrate -- --name init` (in the quick start). The partial-index migration in `apps/api/prisma/sql/one_correct_option.sql` is optional and manual, per the original README.
2. **Docker is the only wired-up way to run it**: the API reads plain environment variables and `DATABASE_URL` is assembled by docker-compose. A non-Docker run must export `DATABASE_URL`, `JWT_ACCESS_SECRET`, `CLIENT_URL` itself.
3. The two archives had diverged `apps/api` content; resolved as in the table above.

## Remaining manual steps
- Run the quick start and confirm `GET http://localhost:5173/api/health` and a demo login.
- If `docker compose up` fails on dependency install, rerun with `-V` (see original README).
- Password reset and email verification now use emailed 6-digit codes (see README, "Email codes"). Configure `EMAIL_PROVIDER` before going live.
