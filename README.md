# HopIn

[![CI](https://github.com/Onopchenko-Mark/hopin/actions/workflows/ci.yml/badge.svg)](https://github.com/Onopchenko-Mark/hopin/actions/workflows/ci.yml)

Youtube link: https://youtu.be/3_uhRK9SMtQ
By Jane Low, Mark Onopchenko, and Julia Park

## Project Description

Commuting across Toronto and the Greater Toronto Area (GTA) can be time-consuming, costly, and inefficient, for both individuals relying on personal vehicles and TTC. While carpooling is a mutually-beneficial and practical solution, it often comes with logistical challenges such as coordinating pickup times, notifying ETAs, and fairly dividing transportation costs.
**HopIn** is a web-based application designed to streamline and enhance the carpooling experience. It enables real-time tracking of both vehicles and passengers, ensuring seamless coordination and transparency. In addition, it automates the calculation and division of carpooling costs (e.g., fuel, tolls), offering a fair and convenient way to manage shared transportation.

## Demo

The app was deployed at hop-in.dev for the course term and is no longer hosted. The [demo video](https://youtu.be/3_uhRK9SMtQ) walks through the full application.

## Run locally

You need Docker with Compose 2.24 or later and a free [Mapbox access token](https://account.mapbox.com/access-tokens/).

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# edit frontend/.env and set NEXT_PUBLIC_MAPBOX_TOKEN
docker compose up --build
```

Open http://localhost:3000 and sign up with an email and password. Every other setting has a working local default, and each variable is described in the two `.env.example` files. Google sign-in (`GOOGLE_CLIENT_ID`) and Stripe (`STRIPE_ENABLED`) are optional and off by default.

- Busy ports: set `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_PORT` or `REDIS_PORT` (defaults 3000, 8080, 5432, 6379), for example `FRONTEND_PORT=13000 BACKEND_PORT=18080 docker compose up --build`. Compose derives the URLs the apps need from these, so the `.env` files stay as they are.
- Hot reload: `docker compose up --build --watch` syncs edits in `backend/` and `frontend/` into the running containers.
- Reset: `docker compose down -v` stops everything and deletes the database and uploaded avatar volumes. Do this too if Postgres refuses to start because an older volume was created by a different major version.
- Without Docker for the apps: use Node 24 (`nvm use` reads `.nvmrc`), start only the databases with `docker compose up -d postgres cache`, then run `npm ci` and `npm run dev` in `backend/` and `frontend/` (the backend also needs `npx prisma migrate deploy` once). npm 11 skips dependency install scripts, so after `npm ci` in `backend/` run `npm rebuild bcrypt @prisma/engines prisma @prisma/client`.

`compose.prod.yaml` is the course deployment's overlay (nginx-proxy with Let's Encrypt), used as `docker compose -f compose.yaml -f compose.prod.yaml up -d`.

## Running the Tests

The backend suite (Vitest, Supertest and socket.io-client) starts the app in-process on an ephemeral port and runs against real Postgres and Redis. With the backend dependencies installed (see above):

```bash
cd backend
npm run test:db         # docker compose up -d --wait postgres cache
npm test                # or npm run test:watch
npm run test:coverage   # v8 coverage; the HTML report is in backend/coverage/
```

Every run drops and recreates the `hopin_test` database from the migrations, and every test starts with empty tables and a flushed Redis database 1, so development data (database `hopin`, Redis database 0) is left alone. If the databases are elsewhere, for example on a changed `POSTGRES_PORT` or `REDIS_PORT`, set `TEST_DATABASE_URL` and `TEST_REDIS_URL`; they default to `postgresql://hopin:hopin@localhost:5432/hopin_test` and `redis://localhost:6379/1`. As a guard, the run stops before touching anything unless the database name ends in `_test` and the Redis URL names a database other than 0 (`redis://host:port/1` and up). Helpers for a signed-in user, the test server and a socket connection are in `backend/tests/helpers.js`. The server logs nothing during a run; `LOG_LEVEL=debug npm test` shows its logs, including every Prisma query.

The suite runs with Stripe off, except `tests/stripe.test.js`, which turns it on for its own module graph. It uses the real Stripe SDK pointed at a closed local port, so webhook signatures are really checked but no request ever reaches Stripe; the calls a test needs are stubbed.

The frontend has unit and component tests (Vitest, with jsdom and Testing Library for components). They need no backend or databases:

```bash
cd frontend
npm test                # or npm run test:watch
```

### Continuous integration

`.github/workflows/ci.yml` runs on every pull request and on every push to `main`. The backend job starts Postgres 17 and Redis 8 as service containers, checks that `prisma/schema.prisma` is valid and matches what the migrations produce (`prisma migrate diff --exit-code`), then runs `npm run lint`, `npm run format:check` and `npm run test:coverage`. The frontend job runs `npm run lint`, `npm run format:check`, `npx tsc --noEmit`, `npm test` and `npm run build`. A third job builds both production Docker images without pushing them. Lint fails on warnings as well as errors, and `npm run format` fixes what `format:check` reports.

The commits listed in `.git-blame-ignore-revs` only reformat code. To have `git blame` skip them:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

## Stripe (optional)

Stripe is off by default. The app runs without any Stripe keys and every feature is free: the `/api/subscriptions` and `/api/webhooks` routes are not mounted and the subscribe page is hidden.

With Stripe on, the core of the app stays free for everyone: signing up, creating and joining groups, live locations, destinations, routes and the driver's heading. A subscription lets the groups a user owns grow past `FREE_GROUP_SIZE` members (default 4) up to the maximum of 12. The owner's subscription decides: joining a full free group answers 402 with a message saying so, and the owner sees an upgrade prompt. All of this is decided in `backend/lib/entitlements.js`.

To turn it on (for example in production, in test mode for a public demo):

1. In the Stripe Dashboard, create a product with a monthly recurring price. Its id goes in `STRIPE_PRICE_STANDARD`; events for any other price are ignored.
2. Save a Customer Portal configuration (Settings > Billing > Customer portal); the "Manage subscription" button opens it.
3. Add a webhook endpoint at `https://<api-host>/api/webhooks` with API version `2025-07-30.basil` (the version of the backend's Stripe SDK; the handlers read the Basil payload shape), subscribed to `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_succeeded`, `invoice.payment_failed` and `customer.deleted`. Locally, `stripe listen --forward-to localhost:8080/api/webhooks` prints a signing secret instead.
4. Backend env: `STRIPE_ENABLED=true`, `STRIPE_SKEY` (secret key), `STRIPE_WEBHOOK_SIGNING_SECRET` (the endpoint's signing secret), `STRIPE_PRICE_STANDARD` (the price id, stored by `npx prisma db seed`) and optionally `FREE_GROUP_SIZE`. The server refuses to start if the first two are missing.
5. Frontend: `NEXT_PUBLIC_STRIPE_ENABLED=true`. Next.js inlines it at build time, so set it before `next build`, or pass `--build-arg NEXT_PUBLIC_STRIPE_ENABLED=true` to `docker build`.

Every subscription event is handled the same way: the backend reads the subscription's current state from Stripe and stores that, so events that arrive late, twice or out of order cannot roll it back. Events that can never apply (an unknown user, price or subscription, an expired checkout) are acknowledged so that Stripe stops retrying them; only failures worth a retry, such as the database or Stripe being unreachable, answer 500. After checkout Stripe sends the user back to the subscribe page, which waits up to 30 seconds for the webhook before showing the subscription.

## Tech Stack

- Frontend Framework: Next.js
- Backend Framework: Express.js
- Database: PostgreSQL
- Authentication: Google OAuth
- Payment: Stripe
- Real-Time Interaction: WebSockets
- Deployment: AWS EC2

## Additional Requirement

A critical feature of our application is the dynamic map view which updates each user’s **real-time location** without requiring a page refresh. By leveraging WebSocket, the map interface will ensure accurate ETAs, timely pickups and better visibility during the commute.

## Milestones

### Alpha Version (June 26, 2025)

Implement core functionalities to create and coordinate carpool groups.

- Authentication with Google OAuth or with email and password.
- Create user profiles. Include name, profile photo, and a home address.
- Create and manage carpool groups. Assign a driver.
- Map integration. Enter trip details (origin, destination, distance) and at this stage, aim for showing users as static markers on the map (i.e., no real-time updates).

### Beta Version (July 10, 2025)

Integrate real-time interaction to the map and optimize user experience.

- Live map that shows where drivers and riders are currently.
- Driver notifies the group when en route and is directed to pick up the nearest passenger.
- Ensure responsive design for mobile use cases.

### Final Version (July 30, 2025)

Polish and monetize the application.

- Monthly subscriptions to use the app. Enable auto-payments.

**Time permitting**, we aim to include an optional feature of splitting carpool costs based on distance, gas price, fuel efficiency, and additional fees. Tasks for each milestones are as follows:

- Alpha: Automatic cost calculation (dependent on distance, fuel efficiency, and gas price) and sharing of the expense. Display owing balance. Also, track transactions (e.g., payment history, outstanding balances).
- Beta: Enable drivers to log additional fees.
- Final: In-app peer-to-peer payments.
