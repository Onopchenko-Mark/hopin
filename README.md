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

Open http://localhost:3000 and sign up with an email and password. Every other setting has a working local default, and each variable is described in the two `.env.example` files. Google sign-in (`GOOGLE_CLIENT_ID`) and Stripe donations (`STRIPE_ENABLED`) are optional and off by default.

- Busy ports: set `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_PORT` or `REDIS_PORT` (defaults 3000, 8080, 5432, 6379), for example `FRONTEND_PORT=13000 BACKEND_PORT=18080 docker compose up --build`. Compose derives the URLs the apps need from these, so the `.env` files stay as they are.
- Hot reload: `docker compose up --build --watch` syncs edits in `backend/` and `frontend/` into the running containers.
- Reset: `docker compose down -v` stops everything and deletes the database and uploaded avatar volumes. Do this too if Postgres refuses to start because an older volume was created by a different major version.
- Without Docker for the apps: use Node 24 (`nvm use` reads `.nvmrc`), start only the databases with `docker compose up -d postgres cache`, then run `npm ci` and `npm run dev` in `backend/` and `frontend/` (the backend also needs `npx prisma migrate deploy` once). npm 11 skips dependency install scripts, so after `npm ci` in `backend/` run `npm rebuild bcrypt @prisma/engines prisma @prisma/client`.

`compose.prod.yaml` is the production stack; see "Deploy to production" below.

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

## Stripe donations (optional)

Every feature of HopIn is free for everyone, with or without Stripe. Stripe only adds an optional one-time donation of CAD $3, $5 or $10. It unlocks nothing: as a thank-you, the donor gets a crown above their marker on the map, next to their name in the group's member list, and on their account.

Stripe is off by default: the `/api/donations` and `/api/webhooks` routes are not mounted and the "Support HopIn" page is hidden. Crowns of earlier supporters still show.

To turn it on (for example in production, in test mode for a public demo):

1. Nothing has to be created in the Stripe Dashboard first: each Checkout Session builds its line item from the chosen amount, and the server accepts only the preset amounts (`DONATION_AMOUNTS` in `backend/controllers/donation-controller.js`). No Stripe customer is created.
2. Add a webhook endpoint at `https://<api-host>/api/webhooks`, subscribed to `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Locally, `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded --forward-to localhost:8080/api/webhooks` prints a signing secret instead.
3. Backend env: `STRIPE_ENABLED=true`, `STRIPE_SKEY` (secret key) and `STRIPE_WEBHOOK_SIGNING_SECRET` (the endpoint's signing secret). The server refuses to start if either is missing.
4. Frontend: `NEXT_PUBLIC_STRIPE_ENABLED=true`. Next.js inlines it at build time, so set it before `next build`, or pass `--build-arg NEXT_PUBLIC_STRIPE_ENABLED=true` to `docker build`.

With a test mode key (`sk_test_...`), the donate page tells visitors that no real money moves and to pay with the test card 4242 4242 4242 4242.

A checkout that Stripe reports paid (`payment_status` `paid`) is stored once as a `Donation` (the Checkout Session id, the amount in cents and the currency) and makes the user a supporter for good; the rest of their group sees the crown right away. Unpaid sessions, such as a delayed payment that has not cleared or an expired checkout, record nothing, and neither do payments on the same Stripe account that the donate page did not start (they lack the donor's id in `metadata.userId`). Events are deduplicated by id in Redis and the session id is unique, so a redelivered event never records a donation twice; only failures worth a retry, such as the database being unreachable, answer 500. Clients only ever see whether a user is a supporter, never what they gave. Donations are kept when an account is deleted, without the link to it. After checkout Stripe sends the user back to the donate page, which thanks them and waits up to 30 seconds for the webhook to turn on the crown.

## Deploy to production

Production is two Compose projects on one server, with nothing built there:

- `deploy/proxy/compose.yaml`: [nginx-proxy](https://github.com/nginx-proxy/nginx-proxy) on ports 80 and 443, which routes each request by host name, and [acme-companion](https://github.com/nginx-proxy/acme-companion), which obtains and renews Let's Encrypt certificates. It creates the Docker network `proxy`. It belongs to no app, so other projects on the same server can sit behind it under their own host names.
- `compose.prod.yaml`: HopIn itself. The frontend and backend images come from GHCR (`ghcr.io/onopchenko-mark/hopin-frontend` and `hopin-backend`, version `IMAGE_TAG`), with Postgres 17 and Redis (password protected) in named volumes, and uploaded avatars in the `uploads` volume. A one-shot `migrate` service runs `prisma migrate deploy` before the backend starts. Only the two app containers join the `proxy` network, and no container publishes a port. Every setting comes from `.env.prod`; `.env.prod.example` lists and explains each one.

### Images

Both production images are multi-stage builds that run as the unprivileged `node` user with `NODE_ENV=production`, and both have a Docker healthcheck. The backend image holds only production dependencies and the generated Prisma client; the frontend image holds Next.js's standalone server. `NEXT_PUBLIC_*` values are compiled into the frontend bundle, so they are build arguments, and a frontend image works only for the API host it was built with:

```bash
docker build -t ghcr.io/onopchenko-mark/hopin-backend:v1 backend
docker build -t ghcr.io/onopchenko-mark/hopin-frontend:v1 \
  --build-arg NEXT_PUBLIC_SERVER_URI=https://api.hopin.example.com \
  --build-arg NEXT_PUBLIC_MAPBOX_TOKEN=pk... \
  --build-arg NEXT_PUBLIC_STRIPE_ENABLED=true \
  frontend
docker push ghcr.io/onopchenko-mark/hopin-backend:v1
docker push ghcr.io/onopchenko-mark/hopin-frontend:v1
```

Build for the server's architecture (add `--platform linux/amd64` on an Apple silicon machine for an x86 server). Server secrets (`JWT_SECRET`, `NEXTAUTH_SECRET`, `GOOGLE_CLIENT_SECRET`, the Stripe keys) never go into an image; the containers get them at runtime.

### First deploy

1. Create the server with Docker installed (2 GB of RAM for HopIn alone), open ports 80 and 443, and point DNS A records for the app host and the API host (for example `hopin.example.com` and `api.hopin.example.com`) at it. Docker keeps container logs forever by default; to rotate them, put `{"log-driver": "json-file", "log-opts": {"max-size": "10m", "max-file": "3"}}` in `/etc/docker/daemon.json` and restart Docker.
2. Copy `compose.prod.yaml`, `.env.prod.example` and `deploy/proxy/compose.yaml` to the server (or clone the repository). If the GHCR packages are private, run `docker login ghcr.io` with a token that has the `read:packages` scope.
3. Start the proxy, once per server:

   ```bash
   echo LETSENCRYPT_EMAIL=you@example.com > deploy/proxy/.env
   docker compose -f deploy/proxy/compose.yaml up -d
   ```

4. Configure and start HopIn:

   ```bash
   cp .env.prod.example .env.prod   # fill in every value; see the comments
   docker compose -f compose.prod.yaml --env-file .env.prod up -d
   ```

   Certificates are issued within a minute or two of the containers starting.

5. With Google sign-in, add `https://<app-host>/api/auth/callback/google` to the OAuth client's redirect URIs. With Stripe on (the default in `.env.prod.example`), follow "Stripe donations (optional)" above; the webhook endpoint is `https://<api-host>/api/webhooks`.

To deploy a new version, set `IMAGE_TAG` in `.env.prod` and run `docker compose -f compose.prod.yaml --env-file .env.prod pull`, then the same `up -d`; pending migrations run before the new backend starts.

Another app can share the proxy: join the external `proxy` network and set `VIRTUAL_HOST`, `VIRTUAL_PORT` and `LETSENCRYPT_HOST` on its public containers. Service names are visible to every project on that network, so the HopIn frontend reaches its backend through the alias `hopin-backend` instead of the name `backend`, and other apps should likewise not rely on generic names there.

### Backups

A nightly database dump from cron (`crontab -e`; `%` must be escaped there), keeping two weeks, with the stack in `/srv/hopin` and an existing `/srv/hopin/backups` directory:

```cron
0 3 * * * cd /srv/hopin && docker compose -f compose.prod.yaml --env-file .env.prod exec -T postgres pg_dump -U hopin -Fc hopin > backups/hopin-$(date +\%F).dump && find backups -name '*.dump' -mtime +14 -delete
```

Restore one with `docker compose -f compose.prod.yaml --env-file .env.prod exec -T postgres pg_restore -U hopin -d hopin --clean --if-exists < backups/hopin-<date>.dump`. Avatars live in the `hopin-prod_uploads` volume; `docker run --rm -v hopin-prod_uploads:/uploads:ro -v "$PWD/backups":/backups alpine tar czf /backups/uploads.tgz -C /uploads .` archives them. Copy backups off the server as well.

## Tech Stack

- Frontend Framework: Next.js
- Backend Framework: Express.js
- Database: PostgreSQL
- Authentication: Google OAuth
- Donations: Stripe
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

## License

MIT. See [LICENSE](LICENSE).
