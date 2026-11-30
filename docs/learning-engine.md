# Adaptive learning engine

Optimises for **learning**, not engagement: it estimates what each user knows, finds what they struggle
with, and picks the next most useful question. Deterministic rules and weighted scoring only (no ML
infrastructure), built so better models can be plugged in later.

Code: `apps/api/src/modules/learning/`. The algorithm modules are pure (no database), the services read and
write PostgreSQL.

## What was reused, what is new

| Existing, reused as is | New |
|---|---|
| `UserProgress` (per user and question counters, mistakes notebook) | `UserTopicMastery`: estimates per category, subcategory and topic |
| `UserAnswer`, `ExamAttempt`, grading, both correction modes | `ExamAttemptQuestion.recommendation` (why a question was picked) |
| `createAttempt` (exam creation), `saveAnswer`, `submitExam`, results | `POST /exams/generate?strategy=adaptive` is a thin layer over `createAttempt` |
| `/progress/weak-topics`, `/progress/revision` | extended with extra fields, same existing fields |
| `loadSubcategoryLookup` (moved to `lib/taxonomy-lookup.ts`, shared) | `/progress/mastery`, `/learning-profile`, `/recommendations`, `/learning-analytics` |

No second exam engine, no second answer log: `UserTopicMastery` only stores *estimates*; counts per question stay in
`UserProgress`, answers in `UserAnswer`. The table can always be rebuilt from `UserAnswer`
(`npm run learning:backfill`).

## Knowledge profile

Three levels: **category**, **subcategory**, **topic**. The question bank has no topic field, so a topic is a
**question tag inside a subcategory**. Tags that are not concepts are ignored (`code-output`, `basics`,
`fundamentals`, `general`, and any tag that repeats the subcategory or category name). See `topics.ts`.
Questions with no remaining tag only update the category and subcategory rows.

Per row: mastery (0-100), attempts, correct, incorrect, accuracy, recent results (last 20), consecutive correct,
average response time, last practice date, next revision date, accuracy per difficulty (and the highest difficulty
handled), confidence.

**Only graded answers count, once.** The profile is written by `recordGradedAnswers`, called in the same database
transaction as the two places where an answer becomes graded:
- immediate correction: when the answer is created (answering the same question again is refused and rolls back);
- correction after submission: when the attempt is closed (only one request can close it); nothing is recorded before.

Submitting twice, or submitting an immediate-mode attempt, records nothing more. A per-user advisory lock serialises
concurrent updates. Response time is stored only for immediate mode and only if between 1 s and 10 min.

## Mastery estimation (`mastery.ts`)

Baseline, exposed as `baselineEwma`: `M_new = 0.8 x M_old + 0.2 x R`. The model that runs (`ewma-v1`) adds:

| Concern | Rule |
|---|---|
| Few attempts | the weight of the latest answer is `max(0.2, 1/(attempts+3))`: early answers move the estimate faster |
| Difficulty | the weight is multiplied by 1.3 for a success on hard or a failure on easy, 0.75 for the opposite |
| Repeated mistakes | a wrong answer after 2+ wrong answers weighs x1.25 |
| Recency | the weight formula favours recent results; mastery above 0.5 also decays towards 0.5 with a 60 day half-life when not practiced (weak topics do not "improve" by neglect) |
| Consistency | alternating results lower the **confidence** and shorten revision intervals |

**Confidence** = `n/(n+4)` reduced when results are erratic. A row is `insufficient_data` (never `weak`) below 4
answers or confidence 0.35. Status bands: weak < 40, developing < 70, strong < 90, mastered >= 90.

**BKT later:** `MasteryModel` is an interface (`update(state, observation) -> mastery`). A BKT model implements it,
is added to `MODELS`, and the `model` column records which one produced a row; then run `learning:backfill`.
Schedule, difficulty and ranking only read `mastery` and the counters.

## Weakness detection (`weakness.ts`)

Per row: weak categories / subcategories / topics, frequently misunderstood concepts (3+ wrong in the last 6),
declining topics (last 5 results at least 25 points under the 15 before), stale or overdue topics, and topics good on
easy but poor on hard questions. `priorityAreas` are the weakest subcategories (or the least developed if none is
weak). Strong subjects are never excluded from recommendations: they return through spaced repetition.

## Spaced repetition (`spaced-repetition.ts`)

Scheduled per category/subcategory/topic row. Stage s means s successful reviews: next review after 1, 3, 7, 14,
30 days, then x1.5 up to 90. The interval is scaled 0.7-1.3 by mastery and consistency.
- the first answer ever schedules a review in about a day;
- a correct answer advances the stage only when the review is **due** (cramming does not climb the ladder);
- answers within 6 h belong to one study session: the stage moves once, not once per question;
- a mistake goes back two stages (to the start after repeated mistakes).

## Difficulty adaptation (`difficulty-adaptation.ts`)

Each row keeps a level (easy / medium / hard), starting at medium. Every 3 correct answers in a row raise it (if the
question was at least at that level and recent accuracy >= 80%); every 2 wrong in a row lower it. Inconsistent results keep the
level and flag `extraPractice`. When struggling, harder questions are penalised further (reinforce fundamentals).

## Ranking (`ranking.ts`)

For each candidate question, four factors in 0..1:

| Factor | Weight | How |
|---|---|---|
| Weakness | 0.45 | `1 - mastery` of its topic and subcategory, pulled towards 0.5 when data is thin; +0.2 if the question is in the mistakes notebook |
| Revision urgency | 0.25 | 0 not due, 0.5 when due, 1 a full interval overdue; a missed question is due again after 1 day |
| Novelty | 0.15 | unseen question and barely met concept |
| Exam relevance | 0.15 | per subject (`exam-relevance.ts`); a verified past exam question gets +0.25 |

`Priority = sum(weight x factor)`. Then multipliers adapt to the learner: difficulty fit (1 / 0.8 / 0.5), mastered and not
due (x0.5), answered in the last 12 h (x0.05). The weights are configurable: defaults in `learning.config.ts`, override with the
`LEARNING_WEIGHTS` environment variable (`weakness=0.5,revision=0.2,novelty=0.15,relevance=0.15`, normalised to sum to 1).

**Exam relevance values are editorial starting points**, not measured. No verified past paper is in the bank yet. Recalibrate
them from real papers (`exam-relevance.ts`). Past-exam questions are only those with a verified source in the content pipeline and are
labelled (`source: "past_exam"`, `examYear`).

## Session mix (`session-mix.ts`)

Each question belongs to one strategy: **weak** (weak topic or missed question), **spaced** (this concept is due),
**unseen** (never practiced topic inside a subject the user already studies), **explore** (everything else, including subjects
never touched; sampled at random weighted by score). For 25 questions the starting split is 12 / 6 / 4 / 3
and it adapts: new user = all exploration; nothing weak or due = those slots go to the others; 40%+ weak = +10 points for weak; under 30%
subject coverage = +8 points for unseen; sessions of 5+ always keep one exploration question. A strategy that cannot fill its slots hands them
to the others. No duplicates; at most 25% of a session from one concept and 50% from one subject (relaxed only if the bank is too small); the
final order interleaves strategies and avoids the same concept twice in a row.

## Smart Feed

`GET /progress/recommendations` is a read-only preview with a `reason` per question (FR/EN). `POST /exams/generate?strategy=adaptive`
creates the attempt and stores the same reasons, so the client shows "why" while answering and when resuming. For a continuous feed: start
a 10 question adaptive session with immediate correction, then start the next one when it ends.

## Operations

1. `prisma migrate dev --name learning_profile` (adds `UserTopicMastery`, `MasteryScope`, `ExamAttemptQuestion.recommendation`).
2. `npm run learning:backfill` to build profiles from existing answers. Until then, users with history are still recognised through
   `UserProgress`, but their mastery estimates start empty.
3. After changing the model or the topic rules, run the backfill again.

## Known limits

- Topics come from tags: tag quality sets topic quality. Adding a real `topic` field to the question schema would improve it.
- Candidates are loaded in memory and ranked per request (three queries). Fine for thousands of questions; push the filtering
  into SQL if the bank grows to tens of thousands.
- "Improvement over time" replays up to the last 20,000 graded answers through the model instead of storing snapshots.
- The checkpoints of that series use end of day in UTC.
- Not built: the web app is still a stub, so there is no Smart Feed screen yet; the API is ready for it.

## Extension points

| Future | Where |
|---|---|
| BKT | implement `MasteryModel`, register in `MODELS` |
| DKT | same interface, trained offline; `UserAnswer` is the training log |
| Contextual bandits | replace the weighted sampling of the explore strategy and the weights with a policy over the same `Scored` factors |
| Collaborative filtering | add a fifth factor in `ranking.ts` and a weight in `learning.config.ts` |
