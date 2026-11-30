# QuizIT: merged project (API + web)

Single archive containing the Express/Prisma/PostgreSQL API (`apps/api`) and the React/Vite web app
(`apps/web`). The layout follows the project's existing npm-workspaces monorepo convention, so each app
stays independently maintainable. See `MERGE_REPORT.md` for what was merged and what was verified.

## Quick start (Docker, recommended)

    sh scripts/setup-env.sh                 # creates .env with generated JWT secret + DB password
    docker compose up --build -V            # postgres + api (:4000) + web (:5173)

    # first run only, in a second terminal:
    docker compose exec api npm run db:migrate -- --name init
    docker compose exec api npm run content:validate
    docker compose exec api npm run db:seed

Open http://localhost:5173. The "demo" button on the login page uses the demo account created by the API.
To get an admin account, set `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in `.env` before `db:seed`.

How the web app reaches the API: the browser calls `/api/...` on the web origin (5173) and the Vite dev
server proxies it to the API (`VITE_API_PROXY_TARGET`, set by docker-compose to `http://api:4000`).
Because it is same-origin, the httpOnly refresh cookie (`qcm_refresh`) works without CORS tricks.
To call the API directly instead, set `VITE_API_URL=http://localhost:4000/api` for the web app; the API
already allows `CLIENT_URL` (default `http://localhost:5173`) with credentials.

### Email codes (verification and password recovery)

Registration and "Forgot password" send a 6-digit code by email. Configure delivery in `.env`
(all variables are documented in `.env.example`):

| `EMAIL_PROVIDER` | Use | Required variables |
|---|---|---|
| `console` (default) | Development only: the email, including the code, is printed in `docker compose logs api`. The API refuses to start in production with it | none |
| `smtp` | Any SMTP server or relay (Brevo, Mailgun, SendGrid, Amazon SES, Gmail app password, Resend SMTP) | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` |
| `resend` | Resend HTTP API | `RESEND_API_KEY`, `EMAIL_FROM` (verified domain) |

Local inbox for testing real emails: `docker compose --profile mail up`, then set `EMAIL_PROVIDER=smtp`,
`SMTP_HOST=mailpit`, `SMTP_PORT=1025` in `.env` and open http://localhost:8025.
Tuning: `OTP_TTL_MINUTES` (5), `OTP_MAX_ATTEMPTS` (5), `OTP_RESEND_COOLDOWN_SECONDS` (60),
`OTP_MAX_SENDS_PER_HOUR` (5), `RESET_GRANT_TTL_MINUTES` (10).

After pulling this change run `docker compose up --build -V` (new dependency `nodemailer`; refresh
`package-lock.json` with `npm install` and commit it) and `docker compose exec api npm run db:migrate`.
The `email_otp` migration marks every existing account as verified, so nobody is locked out.
On a brand-new database it does nothing: create the baseline with `db:migrate -- --name init` and then
apply `apps/api/prisma/sql/one_active_otp.sql` as described in that file.

Required environment variables: see `.env.example` (`POSTGRES_*`, `API_PORT`, `CLIENT_URL`,
`JWT_ACCESS_SECRET` of 32+ characters). Nothing secret is committed.

---

# QuizIT

Preparation platform for Moroccan competitive exams (concours): QCM exams, bilingual
question bank (FR/EN), progress tracking.

## Run (development)

    cp .env.example .env        # set POSTGRES_PASSWORD and JWT_ACCESS_SECRET
    docker compose up --build -V

- API health: http://localhost:4000/api/health
- Web: http://localhost:5173

`-V` (renew anonymous volumes) is needed whenever dependencies change, otherwise the
containers keep an old `node_modules`.

## Database and content

    docker compose exec api npm run db:migrate -- --name init     # first time only
    docker compose exec api npm run content:validate
    docker compose exec api npm run db:seed

Commit the generated `apps/api/prisma/migrations/` folder.

### One correct option per question (recommended, once)

Prisma cannot express partial indexes, so this guarantee is added as a custom migration:

    docker compose exec api npx prisma migrate dev --create-only --name one_correct_option

Open the new, empty `apps/api/prisma/migrations/<timestamp>_one_correct_option/migration.sql`,
paste the contents of `apps/api/prisma/sql/one_correct_option.sql`, then:

    docker compose exec api npx prisma migrate dev

Run `db:seed` afterwards to confirm re-seeding still works.

## Question bank

    docker compose exec api npm run content:report       # progress against the plan
    docker compose exec api npm run content:verify-db    # check the import and run real exams on it

Details and writing rules: `docs/question-bank.md`.

## Tests

    docker compose exec api npm test

Real-PostgreSQL tests for the learning engine (skipped by `npm test`):

    docker compose exec -e TEST_DATABASE_URL=postgresql://USER:PASS@postgres:5432/qcm_test api sh -c "npx prisma db push --skip-generate && npm run test:integration"

## Adaptive learning

Smart Feed, adaptive revision sessions and learning analytics: `docs/learning-engine.md`.
After applying the migration that adds `UserTopicMastery`, build the profiles of existing users once:

    docker compose exec api npm run learning:backfill

## Layout

- `apps/api`: Express + TypeScript API, Prisma schema, content and scripts
- `apps/web`: React + Vite app
- `packages/shared`: Zod schemas shared by API, web and content scripts
- `docs/api.md`: endpoint reference
- `docs/question-bank.md`: question bank plan, writing rules and commands
- `docs/requests.http`: ready-to-run requests for the REST Client extension (VS Code)