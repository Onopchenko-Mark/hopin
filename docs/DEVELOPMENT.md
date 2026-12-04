# Developing HopIn

Tests, continuous integration and repository rules in detail. To get the app running first, see [Run locally](../README.md#run-locally); for production, see [DEPLOY.md](DEPLOY.md).

- [Backend tests](#backend-tests)
- [Frontend tests](#frontend-tests)
- [End-to-end tests](#end-to-end-tests)
- [Continuous integration](#continuous-integration)
- [Dependency updates](#dependency-updates)
- [Branch protection](#branch-protection)
- [Formatting commits and git blame](#formatting-commits-and-git-blame)

## Backend tests

The backend suite (Vitest, Supertest and socket.io-client) starts the app in-process on an ephemeral port and runs against real Postgres and Redis. With the backend dependencies installed (see [Run locally](../README.md#run-locally), "Without Docker for the apps"):

```bash
cd backend
npm run test:db         # docker compose up -d --wait postgres cache
npm test                # or npm run test:watch
npm run test:coverage   # v8 coverage; the HTML report is in backend/coverage/
```

Every run drops and recreates the `hopin_test` database from the migrations, and every test starts with empty tables and a flushed Redis database 1, so development data (database `hopin`, Redis database 0) is left alone.

If the databases are elsewhere, for example on a changed `POSTGRES_PORT` or `REDIS_PORT`, set `TEST_DATABASE_URL` and `TEST_REDIS_URL`; they default to `postgresql://hopin:hopin@localhost:5432/hopin_test` and `redis://localhost:6379/1`. As a guard, the run stops before touching anything unless the database name ends in `_test` and the Redis URL names a database other than 0 (`redis://host:port/1` and up).

Helpers for a signed-in user, the test server and a socket connection are in `backend/tests/helpers.js`. The server logs nothing during a run; `LOG_LEVEL=debug npm test` shows its logs, including every Prisma query.

The suite runs with Stripe off, except `tests/stripe.test.js`, which turns it on for its own module graph. It uses the real Stripe SDK pointed at a closed local port, so webhook signatures are really checked but no request ever reaches Stripe; the calls a test needs are stubbed.

## Frontend tests

The frontend has unit and component tests (Vitest, with jsdom and Testing Library for components). They need no backend or databases:

```bash
cd frontend
npm test                # or npm run test:watch
```

## End-to-end tests

The browser tests (Playwright, in `e2e/`) drive the real app: both production images, built from the checkout, with Postgres and Redis, as `e2e/compose.yaml` describes. Stripe and Google sign-in are off, and the tests answer every Mapbox request themselves, so no token is needed and nothing reaches Mapbox. They cover two people in one group (the driver sees a rider join and removes them, and the rider is sent home at once), the one-click demo, and signing in and out, including the notice after a session ends.

```bash
docker compose -f e2e/compose.yaml up --build --wait   # the app on :13000, the API on :18080
cd e2e
npm ci
npx playwright install chromium   # once
npx playwright test               # --ui or --headed to watch
docker compose -f compose.yaml down -v
```

`FRONTEND_PORT` and `BACKEND_PORT` change the host ports; set them for both the stack and the tests. The database lives in memory, so `down -v` leaves nothing behind. Every test signs up its own accounts, so the suite can run again on the same stack. Rebuild the stack (`up --build --wait` again) after changing the app.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to a branch other than `main`, on every pull request, and on every push to `main` as the first stage of the Release workflow (see [How a release works](DEPLOY.md#how-a-release-works)). It has four jobs:

- **backend** starts Postgres 17 and Redis 8 as service containers, fails on any high or critical `npm audit` advisory in a production dependency, checks that `prisma/schema.prisma` is valid and matches what the migrations produce (`prisma migrate diff --exit-code`), then runs `npm run lint`, `npm run format:check` and `npm run test:coverage`.
- **frontend** runs the same `npm audit` check, `npm run lint`, `npm run format:check`, `npx tsc --noEmit`, `npm test` and `npm run build`.
- **docker** builds both production Docker images without pushing them.
- **e2e** starts the end-to-end stack with Docker Compose and runs the browser tests, retrying a failed test once. When it fails, the Playwright report, the traces of the failed tests and the stack's logs are uploaded as the `e2e-report` artifact.

Lint fails on warnings as well as errors, and `npm run format` fixes what `format:check` reports.

## Dependency updates

Dependabot (`.github/dependabot.yml`) checks npm packages (in `backend/`, `frontend/` and `e2e/`), GitHub Actions and Docker images weekly. It opens one pull request per ecosystem for minor and patch updates and a separate one for each major update, except Postgres majors, which need a dump and restore of the data volume and are upgraded by hand. Security updates open as soon as an advisory is published.

## Branch protection

The `main-protect` ruleset makes CI checks required: `main` only accepts a commit whose `backend`, `frontend` and `docker` jobs have already passed. Push the commit on a branch (or open a pull request) first, wait for CI, then fast-forward `main` to it; a push of a commit that has not passed is rejected. The ruleset also blocks force-pushes to `main` and deleting it.

The `e2e` job is not a required check in the ruleset. It still gates production: the Release workflow runs all four jobs again and publishes nothing unless every one passes.

## Formatting commits and git blame

The commits listed in `.git-blame-ignore-revs` only reformat code. To have `git blame` skip them:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```
