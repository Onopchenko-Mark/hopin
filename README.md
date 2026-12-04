# HopIn

[![Release](https://github.com/Onopchenko-Mark/hopin/actions/workflows/release.yml/badge.svg)](https://github.com/Onopchenko-Mark/hopin/actions/workflows/release.yml)

Youtube link: https://youtu.be/3_uhRK9SMtQ
By Jane Low, Mark Onopchenko, and Julia Park

## Project Description

Commuting across Toronto and the Greater Toronto Area (GTA) can be time-consuming, costly, and inefficient, for both individuals relying on personal vehicles and TTC. While carpooling is a mutually-beneficial and practical solution, it often comes with logistical challenges such as coordinating pickup times, notifying ETAs, and fairly dividing transportation costs.
**HopIn** is a web-based application designed to streamline and enhance the carpooling experience. It enables real-time tracking of both vehicles and passengers, ensuring seamless coordination and transparency. In addition, it automates the calculation and division of carpooling costs (e.g., fuel, tolls), offering a fair and convenient way to manage shared transportation.

## Demo

The app was deployed at hop-in.dev for the course term and is no longer hosted. The [demo video](https://youtu.be/3_uhRK9SMtQ) walks through the full application.

To look around without signing up, press "Try the demo" on the sign-in page. It signs you in as a temporary visitor who owns and drives a ready-made group of simulated riders in Toronto, with a planned route and a past trip. The demo and everything in it is deleted after 24 hours, or as soon as you sign out.

## Run locally

You need Docker with Compose 2.24 or later and a free [Mapbox access token](https://account.mapbox.com/access-tokens/).

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# edit frontend/.env and set NEXT_PUBLIC_MAPBOX_TOKEN
docker compose up --build
```

Open http://localhost:3000 and sign up with an email and password. Every other setting has a working local default, and each variable is described in the two `.env.example` files. Google sign-in (`GOOGLE_CLIENT_ID`) and Stripe donations (`STRIPE_ENABLED`) are optional and off by default. Signing in with Google to an account that was created with a password makes Google its only way to sign in and signs out its other sessions, because nothing proved that whoever chose the password owns the email.

- Busy ports: set `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_PORT` or `REDIS_PORT` (defaults 3000, 8080, 5432, 6379), for example `FRONTEND_PORT=13000 BACKEND_PORT=18080 docker compose up --build`. Compose derives the URLs the apps need from these, so the `.env` files stay as they are.
- Hot reload: `docker compose up --build --watch` syncs edits in `backend/` and `frontend/` into the running containers.
- Reset: `docker compose down -v` stops everything and deletes the database and uploaded avatar volumes. Do this too if Postgres refuses to start because an older volume was created by a different major version.
- Without Docker for the apps: use Node 24 (`nvm use` reads `.nvmrc`), start only the databases with `docker compose up -d postgres cache`, then run `npm ci` and `npm run dev` in `backend/` and `frontend/` (the backend also needs `npx prisma migrate deploy` once). npm 11 skips dependency install scripts, so after `npm ci` in `backend/` run `npm rebuild bcrypt @prisma/engines prisma`, then `npm run build` to generate the Prisma client into `backend/generated/`.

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

### End-to-end tests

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

### Continuous integration

`.github/workflows/ci.yml` runs on every push to a branch other than `main`, on every pull request, and on every push to `main` as the first stage of the Release workflow (see "Deploy to production"). The backend job starts Postgres 17 and Redis 8 as service containers, fails on any high or critical `npm audit` advisory in a production dependency, checks that `prisma/schema.prisma` is valid and matches what the migrations produce (`prisma migrate diff --exit-code`), then runs `npm run lint`, `npm run format:check` and `npm run test:coverage`. The frontend job runs the same `npm audit` check, `npm run lint`, `npm run format:check`, `npx tsc --noEmit`, `npm test` and `npm run build`. A third job builds both production Docker images without pushing them. The `e2e` job starts the end-to-end stack with Docker Compose and runs the browser tests, retrying a failed test once; when it fails, the Playwright report, the traces of the failed tests and the stack's logs are uploaded as the `e2e-report` artifact. Lint fails on warnings as well as errors, and `npm run format` fixes what `format:check` reports.

Dependabot (`.github/dependabot.yml`) checks npm packages (in `backend/`, `frontend/` and `e2e/`), GitHub Actions and Docker images weekly. It opens one pull request per ecosystem for minor and patch updates and a separate one for each major update, except Postgres majors, which need a dump and restore of the data volume and are upgraded by hand; security updates open as soon as an advisory is published.

The `main-protect` ruleset makes these checks required: `main` only accepts a commit whose `backend`, `frontend`, `docker` and `e2e` jobs have already passed. Push the commit on a branch (or open a pull request) first, wait for CI, then fast-forward `main` to it; a push of a commit that has not passed is rejected. The ruleset also blocks force-pushes to `main` and deleting it.

The commits listed in `.git-blame-ignore-revs` only reformat code. To have `git blame` skip them:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

## Stripe donations (optional)

Every feature of HopIn is free for everyone, with or without Stripe. Stripe only adds an optional one-time donation of CAD $3, $5 or $10. It unlocks nothing: as a thank-you, the donor gets a crown above their marker on the map, next to their name in the group's member list, and on their account.

Stripe is off by default: the `/api/donations` and `/api/webhooks` routes are not mounted and the Support HopIn tab of the account window is hidden. Crowns of earlier supporters still show.

To turn it on (for example in production, in test mode for a public demo):

1. Nothing has to be created in the Stripe Dashboard first: each Checkout Session builds its line item from the chosen amount, and the server accepts only the preset amounts (`DONATION_AMOUNTS` in `backend/controllers/donation-controller.js`). No Stripe customer is created.
2. Add a webhook endpoint at `https://<api-host>/api/webhooks`, subscribed to `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Locally, `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded --forward-to localhost:8080/api/webhooks` prints a signing secret instead.
3. Backend env: `STRIPE_ENABLED=true`, `STRIPE_SKEY` (secret key) and `STRIPE_WEBHOOK_SIGNING_SECRET` (the endpoint's signing secret). The server refuses to start if either is missing.
4. Frontend: `NEXT_PUBLIC_STRIPE_ENABLED=true`. Next.js inlines it at build time, so set it before `next build`, or pass `--build-arg NEXT_PUBLIC_STRIPE_ENABLED=true` to `docker build`.

With a test mode key (`sk_test_...`), the Support HopIn tab tells visitors that no real money moves and to pay with the test card 4242 4242 4242 4242. With a live key, demo accounts cannot donate.

A checkout that Stripe reports paid (`payment_status` `paid`) is stored once as a `Donation` (the Checkout Session id, the amount in cents and the currency) and makes the user a supporter for good; the rest of their group sees the crown right away. Unpaid sessions, such as a delayed payment that has not cleared or an expired checkout, record nothing, and neither do payments on the same Stripe account that the Support HopIn tab did not start (they lack the donor's id in `metadata.userId`). Events are deduplicated by id in Redis and the session id is unique, so a redelivered event never records a donation twice; only failures worth a retry, such as the database being unreachable, answer 500. Clients only ever see whether a user is a supporter, never what they gave. Donations are kept when an account is deleted, without the link to it. After checkout Stripe sends the user back to the page they donated from, with the Support HopIn tab open, which thanks them and waits up to 30 seconds for the webhook to turn on the crown.

## Deploy to production

Production is one server shared with other projects. The server itself (Docker, the `deploy` user, SSH hardening and a shared reverse proxy) is set up by the portfolio-server repository, not by HopIn: [nginx-proxy](https://github.com/nginx-proxy/nginx-proxy) on ports 80 and 443 routes each request by host name, and [acme-companion](https://github.com/nginx-proxy/acme-companion) obtains and renews Let's Encrypt certificates. The proxy creates the Docker network `proxy`; HopIn is one app that joins it. Nothing is built on the server: GitHub Actions builds the images and the server pulls them.

`compose.prod.yaml` is HopIn itself, from `ghcr.io/onopchenko-mark/hopin-frontend` and `hopin-backend` at version `IMAGE_TAG`, with Postgres 17 and Redis (password protected, with an append-only file) in named volumes and uploaded avatars in the `uploads` volume. A one-shot `migrate` service runs `prisma migrate deploy` before the backend starts. Only the two app containers join the `proxy` network, and no container publishes a port. Each container keeps at most three log files of 10 MB. Every setting comes from `.env.prod`; `.env.prod.example` explains each one.

Both images are multi-stage builds that run as the unprivileged `node` user, with a Docker healthcheck. The backend has two status routes: `/api/health` answers as long as the process runs, and `/api/ready` also checks that Postgres and Redis answer within two seconds (503 if not) and reports the commit the image was built from as `version`; the backend healthcheck uses `/api/ready`. `NEXT_PUBLIC_*` values are compiled into the frontend bundle, so they are build arguments and a frontend image works only for the API host it was built with. Server secrets never go into an image; the containers get them at runtime.

### How a release works

`.github/workflows/release.yml` runs on every push to `main` (unless only Markdown files changed), when started from the Actions tab, or when a `v*` tag is pushed:

1. It checks the frontend build variables, then runs the whole CI workflow on the commit; nothing is published unless both pass.
2. It builds both images for `linux/amd64` and pushes them to GHCR tagged with the commit SHA and `latest`.
3. Unless it was started by hand with "deploy" unticked, it connects to the server over SSH as `deploy` (the host key is pinned), stages `compose.prod.yaml`, `deploy/deploy.sh` and `deploy/backup.sh` from the same commit in `/srv/hopin/.incoming`, and runs the staged `deploy.sh <sha>` there. That script stops with a pointer to the portfolio-server setup if the `proxy` network is missing, installs the nightly backup, pulls, and only then moves the staged files into place and writes the SHA into `IMAGE_TAG` in `.env.prod` (so a deploy that stops earlier leaves the running version's files and tag alone), runs `docker compose up -d --wait` (migrations first), and fails the job unless every service is healthy, printing the status and the last log lines of the services that are not. If they are not, it goes back to the version that ran before (see "Deploying and rolling back") and still fails the job. On success it removes HopIn images no container uses.
4. Finally, from outside, it waits up to two minutes for `https://api.gohopin.dev/api/ready` to report the new commit as `version`, and checks that `https://gohopin.dev` loads.

Only one release runs at a time, in push order: a newer push waits for the running release and replaces any release still waiting, so production never goes back to an older commit. A running release is never cancelled.

`.github/workflows/uptime.yml` checks the same two addresses every 30 minutes (and from the Actions tab). A failed run is the alert: GitHub emails it to whoever last changed the schedule. GitHub turns off scheduled workflows after 60 days without activity in the repository; Actions > Uptime > Enable workflow turns it back on. Both workflows name the production addresses, so a fork changes them there.

### One-time setup

1. **Server.** Set up the server with the portfolio-server repository (its README covers the Lightsail instance, static IP, firewall and bootstrap). Then create DNS A records for the app host and the API host (for example `hopin.example.com` and `api.hopin.example.com`) pointing at the static IP, DNS only (not proxied through a CDN), so Let's Encrypt and WebSockets reach nginx-proxy directly.
2. **Deploy key.** On your machine, create the key pair GitHub Actions will log in with:

   ```bash
   ssh-keygen -t ed25519 -N '' -C hopin-deploy -f hopin-deploy
   ```

3. **Register the app.** Run portfolio-server's `add-app.sh` on the server with the public key (this reads the key on your machine; the path is where the portfolio-server README puts its copy, and `ssh` needs `-i <key file>` unless you use the SSH alias from that README):

   ```bash
   ssh ubuntu@<static-ip> "sudo bash portfolio-server/add-app.sh hopin '$(cat hopin-deploy.pub)'"
   ```

   It creates `/srv/hopin` and `/srv/hopin/backups`, lets the key log in as `deploy` (without forwarding or a terminal), and prints the `known_hosts` line for step 5. It is safe to run again.

4. **Server settings.** As `deploy` (`sudo -iu deploy`), create `.env.prod` with fresh secrets, then fill in `APP_HOST`, `API_HOST` and the optional settings:

   ```bash
   cd /srv/hopin
   curl -fsSL https://raw.githubusercontent.com/Onopchenko-Mark/hopin/main/.env.prod.example -o .env.prod
   chmod 600 .env.prod
   for v in POSTGRES_PASSWORD REDIS_PASSWORD JWT_SECRET NEXTAUTH_SECRET; do
     sed -i "s/^$v=$/$v=$(openssl rand -hex 32)/" .env.prod
   done
   nano .env.prod
   ```

   The loop fills only empty values, so running it again never replaces a secret (changing `POSTGRES_PASSWORD` after the first start would lock the backend out of the existing database). Until Stripe is set up, set `STRIPE_ENABLED=false`: with it on, the backend refuses to start without the Stripe keys.

5. **GitHub.** In the repository settings:
   - Under Secrets and variables > Actions > Variables, add the frontend build arguments: `NEXT_PUBLIC_SERVER_URI` (`https://<api-host>`, without a trailing slash), `NEXT_PUBLIC_MAPBOX_TOKEN` (best restricted to `https://<app-host>` in the Mapbox account) and `NEXT_PUBLIC_STRIPE_ENABLED` (`true` or `false`, the same as `STRIPE_ENABLED` in `.env.prod`). The release stops within seconds if one is missing or malformed.
   - Under Environments, create `production` (optionally limited to the `main` branch and `v*` tags; do not add required reviewers, or every push to `main` waits for an approval) with the secrets `DEPLOY_HOST` (the static IP), `DEPLOY_USER` (`deploy`), `DEPLOY_SSH_KEY` (the whole private key file `hopin-deploy`) and `DEPLOY_KNOWN_HOSTS` (the line `add-app.sh` printed, starting with the static IP). Then delete the private key from your machine; a new pair can always be added with `add-app.sh`.
6. **First release.** Under Actions > Release > Run workflow, untick "deploy" and run it on `main`. That creates both GHCR packages, as private ones. Make each public (the package's settings > Change visibility); the images hold no secrets, since `NEXT_PUBLIC_*` values reach every browser anyway. To keep them private instead, log in once on the server as `deploy` with `docker login ghcr.io -u <github-user>` and a personal access token with the `read:packages` scope.
7. **First deploy.** Run the workflow again with "deploy" ticked. Certificates are issued within a minute or two. With Google sign-in, add `https://<app-host>/api/auth/callback/google` to the OAuth client's redirect URIs; with Stripe, follow "Stripe donations (optional)" above (the webhook endpoint is `https://<api-host>/api/webhooks`).

### Deploying and rolling back

Merging or pushing to `main` (once CI has passed on the commit, see "Continuous integration") deploys it: once CI passes, the new images go live within minutes. To deploy by hand, run the Release workflow on `main` with "deploy" ticked, or push a tag (`git tag v1.2.0 && git push origin v1.2.0`). Pending migrations run before the new backend starts.

When the new version does not come up healthy, `deploy.sh` writes the previous `IMAGE_TAG` back and starts the previous backend and frontend again with the new compose file, then fails the job either way; the log says whether the rollback came up. Any migration the failed version applied stays, which is safe because migrations are additive (expand, then contract): a release never drops or renames anything the release before it still uses, and that removal waits for a later release. A migration that failed part way must be fixed by hand (`npx prisma migrate resolve` in the `migrate` service) before the next deploy, because until then `prisma migrate deploy` refuses to run. To go back to an earlier version, open its Release run and re-run its `deploy` job (GitHub allows re-runs for 30 days), which stages that commit's compose file and scripts and deploys its images. On the server, `bash /srv/hopin/deploy/deploy.sh <sha>` as `deploy` does the same with the files already there. Migrations are not reverted: an older backend runs against the newer schema, so restore a backup if a migration itself has to be undone (see "Backups" for how; it loses every write made after that backup).

`IMAGE_TAG` in `.env.prod` always names the deployed version, so `docker compose -f compose.prod.yaml --env-file .env.prod <command>` in `/srv/hopin` works by hand too.

### Backups

Backups are HopIn's own job. Every deploy makes sure the `deploy` user's crontab runs `deploy/backup.sh` every night at 03:00 (server time, UTC on Lightsail); it touches only its own line, marked `# hopin-backup`, so other apps can keep theirs in the same crontab. The script writes a database dump (`hopin-<date>.dump`) and an archive of the avatars (`uploads-<date>.tgz`) to `/srv/hopin/backups` and deletes those older than 14 days. `journalctl -t hopin-backup` shows its output, and `bash /srv/hopin/deploy/backup.sh` runs it by hand. To restore, as `deploy` in `/srv/hopin` and away from 03:00 (the nightly run could back up a half-restored database):

```bash
compose() { docker compose -f compose.prod.yaml --env-file .env.prod "$@"; }
cp backups/hopin-<date>.dump backups/restore.dump  # 1. set the backup aside: step 2 overwrites today's
cp backups/uploads-<date>.tgz backups/restore.tgz
bash deploy/backup.sh                    # 2. a safety copy of the current state, while everything still runs
compose stop frontend backend            # 3. no more writes (this also stops the demo sweeper)
compose exec -T postgres dropdb -U hopin --force hopin   # 4. an empty database
compose exec -T postgres createdb -U hopin hopin
compose exec -T postgres pg_restore -U hopin -d hopin --exit-on-error --single-transaction < backups/restore.dump   # 5.
compose run --rm --no-deps -T backend tar xzf - -C /app/uploads < backups/restore.tgz   # 6. avatars, without starting the API
bash deploy/deploy.sh <sha>              # 7. the release whose migrations match the dump
```

The dump and the archive are taken one after the other while HopIn runs. They still match because the backend keeps an avatar file nobody refers to any more for 24 hours before deleting it (an hourly sweep does that), so a backup run must finish well within that.

Every write made after the backup (accounts, groups, trips, donations, avatars) is lost. Restoring into an empty database, rather than with `pg_restore --clean` over the live one, matters when undoing a migration: tables and constraints it added are unknown to the dump and would survive the restore. If step 5 fails, nothing was committed; repeat steps 4 and 5 rather than starting the backend. Step 6 adds the old avatars back and leaves newer ones in place; the hourly sweep deletes those the restored database does not refer to once they are a day old. Step 7 must deploy a release whose `backend/prisma/migrations` match the dump: the one that was live when the backup was taken, or a newer one with the bad migration removed or replaced (redeploying the release that still has it applies it again). Re-running that release's `deploy` job works too. After step 5, `compose exec -T postgres psql -U hopin -d hopin -c 'SELECT migration_name FROM "_prisma_migrations" ORDER BY finished_at DESC LIMIT 1'` names the dump's last migration. Delete `backups/restore.*` once the restored version runs.

The backups sit on the same disk as the data, so copy them off the server as well, or turn on Lightsail's automatic snapshots.

### Sharing the proxy with other apps

Service names are visible to every project on the `proxy` network, so the HopIn frontend reaches its backend through the alias `hopin-backend` instead of the name `backend`. Other apps should likewise not rely on generic names there.

## Tech Stack

- Frontend Framework: Next.js
- Backend Framework: Express.js
- Database: PostgreSQL
- Authentication: Google OAuth
- Donations: Stripe
- Real-Time Interaction: WebSockets
- Deployment: Docker Compose on AWS Lightsail, released by GitHub Actions through GHCR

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
