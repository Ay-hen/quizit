# QuizIT — Merged Project (API + Web)

A unified archive containing the **Express/Prisma/PostgreSQL API** (`apps/api`) and the **React/Vite web application** (`apps/web`).

The project follows the existing npm-workspaces monorepo structure, keeping each application independently maintainable.

See [`MERGE_REPORT.md`](./MERGE_REPORT.md) for details about the merge and verification results.

---

## Quick Start (Docker — Recommended)

### 1. Configure the environment

```bash
sh scripts/setup-env.sh
```

This script creates a `.env` file with a generated JWT secret and database password.

Alternatively, copy the example environment file:

```bash
cp .env.example .env
```

If you use this alternative, configure the required variables manually.

### 2. Start the application

```bash
docker compose up --build -V
```

This starts:

- PostgreSQL database
- Express API on port `4000`
- React/Vite web application on port `5173`

### 3. Initialize the database (first run only)

Open a second terminal and run:

```bash
docker compose exec api npm run db:migrate -- --name init
docker compose exec api npm run content:validate
docker compose exec api npm run db:seed
```

If migration initialization fails, check the migration status:

```bash
docker compose exec api npx prisma migrate status --schema=apps/api/prisma/schema.prisma
```

If no migration has been created yet, try:

```bash
docker compose exec api npx prisma migrate dev --schema=apps/api/prisma/schema.prisma --name init
```

Then seed the database:

```bash
docker compose exec api npm run db:seed --workspace=@qcm/api
```

### 4. Open the application

- **Web application:** http://localhost:5173
- **API health check:** http://localhost:4000/api/health

The login page includes a **Demo** button that uses the demo account created by the API.

To create an admin account, configure the following variables in `.env` before running the seed command:

```env
SEED_ADMIN_EMAIL=admin@example.com
SEED_ADMIN_PASSWORD=your-secure-password
```

---

## API Connection

By default, the browser communicates with the API through the Vite development server proxy.

The browser sends requests to:

```text
http://localhost:5173/api/...
```

Vite forwards these requests to the API using `VITE_API_PROXY_TARGET`, configured by Docker Compose as:

```text
http://api:4000
```

Because requests use the same origin, the HTTP-only refresh cookie (`qcm_refresh`) works without additional CORS configuration.

### Connecting directly to the API

If you prefer to call the API directly, configure the web application with:

```env
VITE_API_URL=http://localhost:4000/api
```

The API already allows the client origin through `CLIENT_URL`, which defaults to:

```env
CLIENT_URL=http://localhost:5173
```

Credentials are enabled for this connection.

---

## Email Verification and Password Recovery

Registration and password recovery use a six-digit verification code sent by email.

Configure email delivery in `.env`. All supported variables are documented in `.env.example`.

### Supported email providers

| Provider | Description | Required variables |
|---|---|---|
| `console` (default) | Development only. The email and verification code are printed in the API logs. The API refuses to start in production with this provider. | None |
| `smtp` | Supports SMTP servers and relays such as Brevo, Mailgun, SendGrid, Amazon SES, Gmail App Passwords, and Resend SMTP. | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` |
| `resend` | Sends emails through the Resend HTTP API. | `RESEND_API_KEY`, `EMAIL_FROM` (verified domain) |

### Testing emails locally with Mailpit

Start the application with the Mailpit profile:

```bash
docker compose --profile mail up
```

Configure the following variables in `.env`:

```env
EMAIL_PROVIDER=smtp
SMTP_HOST=mailpit
SMTP_PORT=1025
```

Open the Mailpit inbox:

http://localhost:8025

### OTP configuration

The following variables control verification and password-reset behavior:

| Variable | Default | Description |
|---|---:|---|
| `OTP_TTL_MINUTES` | `5` | Verification code expiration time |
| `OTP_MAX_ATTEMPTS` | `5` | Maximum verification attempts |
| `OTP_RESEND_COOLDOWN_SECONDS` | `60` | Minimum delay between resend requests |
| `OTP_MAX_SENDS_PER_HOUR` | `5` | Maximum number of codes sent per hour |
| `RESET_GRANT_TTL_MINUTES` | `10` | Password-reset authorization expiration time |

### Updating after pulling changes

After pulling changes that introduce the new `nodemailer` dependency:

```bash
npm install
docker compose up --build -V
docker compose exec api npm run db:migrate
```

Commit the updated `package-lock.json`.

The `email_otp` migration marks existing accounts as verified to prevent users from being locked out.

For a brand-new database, create the baseline migration first:

```bash
docker compose exec api npm run db:migrate -- --name init
```

Then apply `apps/api/prisma/sql/one_active_otp.sql` as described in that file.

---

## Environment Variables

Refer to `.env.example` for the complete list of supported environment variables.

The main required variables include:

- `POSTGRES_*` — PostgreSQL connection and configuration
- `API_PORT` — API server port
- `CLIENT_URL` — Web application origin
- `JWT_ACCESS_SECRET` — JWT signing secret (at least 32 characters)

**Important:** Never commit real secrets or production credentials to the repository.

---

# QuizIT

**QuizIT** is a preparation platform designed for Moroccan competitive examinations (*concours*).

The platform provides:

- QCM-based exams and practice sessions
- A bilingual question bank (French and English)
- Progress tracking and learning analytics
- Adaptive revision and personalized learning

---

## Development Setup

### 1. Install dependencies and configure the environment

```bash
cp .env.example .env
```

Configure at least:

```env
POSTGRES_PASSWORD=your-database-password
JWT_ACCESS_SECRET=your-secret-of-at-least-32-characters
```

### 2. Start the services

```bash
docker compose up --build -V
```

### 3. Initialize the database (first run only)

```bash
docker compose exec api npm run db:migrate -- --name init
docker compose exec api npm run content:validate
docker compose exec api npm run db:seed
```

### Application URLs

| Service | URL |
|---|---|
| Web application | http://localhost:5173 |
| API health check | http://localhost:4000/api/health |

**Note:** Use the `-V` option whenever dependencies change. It recreates anonymous Docker volumes, ensuring containers do not continue using outdated `node_modules` directories.

---

## Database and Content Management

### Database migrations

Initialize the database:

```bash
docker compose exec api npm run db:migrate -- --name init
```

Validate and seed the content:

```bash
docker compose exec api npm run content:validate
docker compose exec api npm run db:seed
```

Commit the generated `apps/api/prisma/migrations/` directory to version control.

### Enforcing one correct answer per question

Prisma cannot express partial indexes directly. To enforce the rule that each question has at most one correct option, add a custom migration.

Create the migration:

```bash
docker compose exec api npx prisma migrate dev --create-only --name one_correct_option
```

Open the generated migration file:

```text
apps/api/prisma/migrations/<timestamp>_one_correct_option/migration.sql
```

Paste the SQL contents from:

```text
apps/api/prisma/sql/one_correct_option.sql
```

Apply the migration:

```bash
docker compose exec api npx prisma migrate dev
```

Finally, verify that seeding still works:

```bash
docker compose exec api npm run db:seed
```

---

## Question Bank

The question bank contains the platform's QCM content.

Use the following commands to monitor and verify it:

**Check content progress:**

```bash
docker compose exec api npm run content:report
```

**Validate imported questions and run real exam checks:**

```bash
docker compose exec api npm run content:verify-db
```

For content structure, writing rules, and import instructions, see:

[`docs/question-bank.md`](./docs/question-bank.md)

---

## Tests

Run the API test suite:

```bash
docker compose exec api npm test
```

### Integration tests with PostgreSQL

The real-PostgreSQL integration tests are not included in the standard `npm test` command.

Run them separately:

```bash
docker compose exec \
  -e TEST_DATABASE_URL=postgresql://USER:PASS@postgres:5432/qcm_test \
  api sh -c "npx prisma db push --skip-generate && npm run test:integration"
```

Replace `USER` and `PASS` with the appropriate PostgreSQL credentials.

---

## Adaptive Learning

QuizIT includes an adaptive learning engine with:

- Smart Feed
- Adaptive revision sessions
- Learning analytics
- Topic mastery tracking

For implementation details, see:

[`docs/learning-engine.md`](./docs/learning-engine.md)

After applying the migration that introduces `UserTopicMastery`, build learning profiles for existing users once:

```bash
docker compose exec api npm run learning:backfill
```

---

## Project Structure

```text
QuizIT/
├── apps/
│   ├── api/                 # Express + TypeScript API
│   │   ├── prisma/          # Prisma schema, migrations and SQL
│   │   ├── content/         # Question bank content
│   │   └── scripts/         # Database and content scripts
│   │
│   └── web/                 # React + Vite application
│
├── packages/
│   └── shared/              # Shared Zod schemas
│
├── docs/
│   ├── api.md               # API endpoint reference
│   ├── question-bank.md     # Question bank documentation
│   ├── learning-engine.md   # Adaptive learning documentation
│   └── requests.http        # REST Client requests
│
├── scripts/
│   └── setup-env.sh         # Environment setup script
│
├── docker-compose.yml
├── package.json
├── package-lock.json
├── .env.example
└── MERGE_REPORT.md
```

### Main technologies

| Layer | Technologies |
|---|---|
| Backend | Node.js, Express, TypeScript |
| ORM | Prisma |
| Database | PostgreSQL |
| Frontend | React, Vite |
| Validation | Zod |
| Authentication | JWT, HTTP-only refresh cookies |
| Email | Nodemailer, SMTP, Resend |
| Infrastructure | Docker, Docker Compose |
| Package management | npm workspaces |

---

## Documentation

| Document | Description |
|---|---|
| [`MERGE_REPORT.md`](./MERGE_REPORT.md) | Merge details and verification results |
| [`docs/api.md`](./docs/api.md) | API endpoints and usage |
| [`docs/question-bank.md`](./docs/question-bank.md) | Question bank structure and writing rules |
| [`docs/learning-engine.md`](./docs/learning-engine.md) | Adaptive learning engine |

---

**QuizIT — Learn. Practice. Succeed.**