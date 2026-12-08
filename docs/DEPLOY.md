# Deploying HopIn

How HopIn runs in production at https://gohopin.dev (API on `api.gohopin.dev`), and how to set up the same on your own server. For running it on your machine, see [Run locally](../README.md#run-locally).

- [The production stack](#the-production-stack)
- [How a release works](#how-a-release-works)
- [Uptime check](#uptime-check)
- [One-time setup](#one-time-setup)
- [Deploying and rolling back](#deploying-and-rolling-back)
- [Backups](#backups)
- [Sharing the proxy with other apps](#sharing-the-proxy-with-other-apps)
- [Google sign-in](#google-sign-in)
- [Stripe donations](#stripe-donations)

## The production stack

Production is one server shared with other projects. The server itself (Docker, the `deploy` user, SSH hardening and a shared reverse proxy) is set up by the portfolio-server repository, not by HopIn: [nginx-proxy](https://github.com/nginx-proxy/nginx-proxy) on ports 80 and 443 routes each request by host name, and [acme-companion](https://github.com/nginx-proxy/acme-companion) obtains and renews Let's Encrypt certificates. The proxy creates the Docker network `proxy`; HopIn is one app that joins it. Nothing is built on the server: GitHub Actions builds the images and the server pulls them.

portfolio-server is a private companion repository, so this is what it sets up:

- `bootstrap.sh` installs Docker Engine (with container logs capped at three files of 10 MB), daily unattended security updates and, if there is none, a 2 GB swapfile.
- It creates the passwordless `deploy` user in the `docker` group that every app's CI logs in as, and turns off SSH password and root logins.
- It runs nginx-proxy and acme-companion from `/srv/proxy`, which creates the shared `proxy` network; only the proxy publishes ports (80 and 443).
- `add-app.sh <app> <public key>` creates `/srv/<app>` and `/srv/<app>/backups` for `deploy`, adds the key with the `restrict` option (no terminal or port forwarding) and prints the `known_hosts` line CI pins.

`compose.prod.yaml` is HopIn itself, from `ghcr.io/onopchenko-mark/hopin-frontend` and `hopin-backend` at version `IMAGE_TAG`, with Postgres 17 and Redis (password protected, with an append-only file) in named volumes and uploaded avatars in the `uploads` volume. A one-shot `migrate` service runs `prisma migrate deploy` before the backend starts. Only the two app containers join the `proxy` network, and no container publishes a port. Each container keeps at most three log files of 10 MB. Every setting comes from `.env.prod`; `.env.prod.example` explains each one.

Both images are multi-stage builds that run as the unprivileged `node` user, with a Docker healthcheck. The backend has two status routes:

- `/api/health` answers as long as the process runs.
- `/api/ready` also checks that Postgres and Redis answer within two seconds (503 if not) and reports the commit the image was built from as `version`. The backend healthcheck uses this one.

`NEXT_PUBLIC_*` values are compiled into the frontend bundle, so they are build arguments and a frontend image works only for the API host it was built with. Server secrets never go into an image; the containers get them at runtime.

## How a release works

`.github/workflows/release.yml` runs on every push to `main` (unless only Markdown files changed), when started from the Actions tab, or when a `v*` tag is pushed:

1. It checks the frontend build variables, then runs the whole CI workflow on the commit; nothing is published unless both pass.
2. It builds both images for `linux/amd64` and pushes them to GHCR tagged with the commit SHA and `latest`.
3. Unless it was started by hand with "deploy" unticked, it connects to the server over SSH as `deploy` (the host key is pinned), stages `compose.prod.yaml`, `deploy/deploy.sh` and `deploy/backup.sh` from the same commit in `/srv/hopin/.incoming`, and runs the staged `deploy.sh <sha>` there. That script:
   - stops with a pointer to the portfolio-server setup if the `proxy` network is missing;
   - installs the nightly backup;
   - pulls the images, and only then moves the staged files into place and writes the SHA into `IMAGE_TAG` in `.env.prod`, so a deploy that stops earlier leaves the running version's files and tag alone;
   - runs `docker compose up -d --wait` (migrations first) and fails the job unless every service is healthy, printing the status and the last log lines of the services that are not;
   - if they are not, goes back to the version that ran before (see [Deploying and rolling back](#deploying-and-rolling-back)) and still fails the job;
   - on success, removes HopIn images no container uses.
4. Finally, from outside, it waits up to two minutes for `https://api.gohopin.dev/api/ready` to report the new commit as `version`, and checks that `https://gohopin.dev` loads.

Only one release runs at a time, in push order: a newer push waits for the running release and replaces any release still waiting, so production never goes back to an older commit. A running release is never cancelled.

## Uptime check

`.github/workflows/uptime.yml` checks the same two addresses on a 30-minute schedule (and from the Actions tab). GitHub runs schedules best-effort, so in practice the checks can be hours apart; every release also checks both addresses after it deploys. A failed run is the alert: GitHub emails it to whoever last changed the schedule. GitHub turns off scheduled workflows after 60 days without activity in the repository; Actions > Uptime > Enable workflow turns it back on.

Both workflows name the production addresses, so a fork changes them there.

## One-time setup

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
7. **First deploy.** Run the workflow again with "deploy" ticked. Certificates are issued within a minute or two. Then set up [Google sign-in](#google-sign-in) and [Stripe donations](#stripe-donations) if you want them.

## Deploying and rolling back

Merging or pushing to `main` deploys it. `main` only accepts a commit that has already passed CI (see [Continuous integration](DEVELOPMENT.md#continuous-integration)); the release runs CI once more, and the new images go live within minutes of it passing. To deploy by hand, run the Release workflow on `main` with "deploy" ticked, or push a tag (`git tag v1.2.0 && git push origin v1.2.0`). Pending migrations run before the new backend starts.

**Automatic rollback.** When the new version does not come up healthy, `deploy.sh` writes the previous `IMAGE_TAG` back and starts the previous backend and frontend again with the new compose file, then fails the job either way; the log says whether the rollback came up. Any migration the failed version applied stays, which is safe because migrations are additive (expand, then contract): a release never drops or renames anything the release before it still uses, and that removal waits for a later release. A migration that failed part way must be fixed by hand (`npx prisma migrate resolve` in the `migrate` service) before the next deploy, because until then `prisma migrate deploy` refuses to run.

**Going back to an earlier version.** Open its Release run and re-run its `deploy` job (GitHub allows re-runs for 30 days), which stages that commit's compose file and scripts and deploys its images. On the server, `bash /srv/hopin/deploy/deploy.sh <sha>` as `deploy` does the same with the files already there. Migrations are not reverted: an older backend runs against the newer schema, so restore a backup if a migration itself has to be undone (see [Backups](#backups) for how; it loses every write made after that backup).

`IMAGE_TAG` in `.env.prod` always names the deployed version, so `docker compose -f compose.prod.yaml --env-file .env.prod <command>` in `/srv/hopin` works by hand too.

## Backups

Backups are HopIn's own job. Every deploy makes sure the `deploy` user's crontab runs `deploy/backup.sh` every night at 03:00 (server time, UTC on Lightsail); it touches only its own line, marked `# hopin-backup`, so other apps can keep theirs in the same crontab. The script writes a database dump (`hopin-<date>.dump`) and an archive of the avatars (`uploads-<date>.tgz`) to `/srv/hopin/backups` and deletes those older than 14 days. `journalctl -t hopin-backup` shows its output, and `bash /srv/hopin/deploy/backup.sh` runs it by hand.

The backups sit on the same disk as the data, so copy them off the server as well, or turn on Lightsail's automatic snapshots.

### Restoring

As `deploy` in `/srv/hopin`, and away from 03:00 (the nightly run could back up a half-restored database):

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

Every write made after the backup (accounts, groups, trips, donations, avatars) is lost. Notes on the steps:

- **Steps 4 and 5.** Restoring into an empty database, rather than with `pg_restore --clean` over the live one, matters when undoing a migration: tables and constraints it added are unknown to the dump and would survive the restore. If step 5 fails, nothing was committed; repeat steps 4 and 5 rather than starting the backend.
- **Step 6** adds the old avatars back and leaves newer ones in place; the hourly sweep deletes those the restored database does not refer to once they are a day old.
- **Step 7** must deploy a release whose `backend/prisma/migrations` match the dump: the one that was live when the backup was taken, or a newer one with the bad migration removed or replaced (redeploying the release that still has it applies it again). Re-running that release's `deploy` job works too. After step 5, this names the dump's last migration:

  ```bash
  compose exec -T postgres psql -U hopin -d hopin -c 'SELECT migration_name FROM "_prisma_migrations" ORDER BY finished_at DESC LIMIT 1'
  ```

- Delete `backups/restore.*` once the restored version runs.

The dump and the archive are taken one after the other while HopIn runs. They still match because the backend keeps an avatar file nobody refers to any more for 24 hours before deleting it (an hourly sweep does that), so a backup run must finish well within that.

## Sharing the proxy with other apps

Service names are visible to every project on the `proxy` network, so the HopIn frontend reaches its backend through the alias `hopin-backend` instead of the name `backend`. Other apps should likewise not rely on generic names there.

## Google sign-in

Google sign-in is optional; while `GOOGLE_CLIENT_ID` is empty the Google button is hidden and the backend refuses Google sign-ins.

1. Create one OAuth client in the Google Cloud Console with the redirect URI `https://<app-host>/api/auth/callback/google` (locally `http://localhost:3000/api/auth/callback/google`).
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env.prod`, then deploy again: re-run the `deploy` job of the last Release run, or run `bash /srv/hopin/deploy/deploy.sh <sha>` on the server with the SHA that is already live. Locally, set both in `frontend/.env` and the same `GOOGLE_CLIENT_ID` in `backend/.env`.

The backend verifies each Google ID token itself and accepts only tokens issued for this client id with a verified email.

Signing in with Google to an account that was created with a password makes Google its only way to sign in and signs out its other sessions, because nothing proved that whoever chose the password owns the email.

## Stripe donations

Every feature of HopIn is free for everyone, with or without Stripe. Stripe only adds an optional one-time donation of CAD $3, $5 or $10. It unlocks nothing: as a thank-you, the donor gets a crown above their marker on the map, next to their name in the group's member list, and on their account.

Stripe is off by default: the `/api/donations` and `/api/webhooks` routes are not mounted and the Support HopIn tab of the account window is hidden. Crowns of earlier supporters still show.

To turn it on (for example in production, in test mode for a public demo):

1. Nothing has to be created in the Stripe Dashboard first: each Checkout Session builds its line item from the chosen amount, and the server accepts only the preset amounts (`DONATION_AMOUNTS` in `backend/controllers/donation-controller.js`). No Stripe customer is created.
2. Add a webhook endpoint at `https://<api-host>/api/webhooks`, subscribed to `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Locally, `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded --forward-to localhost:8080/api/webhooks` prints a signing secret instead.
3. Backend env: `STRIPE_ENABLED=true`, `STRIPE_SKEY` (secret key) and `STRIPE_WEBHOOK_SIGNING_SECRET` (the endpoint's signing secret). The server refuses to start if either is missing.
4. Frontend: `NEXT_PUBLIC_STRIPE_ENABLED=true`. Next.js inlines it at build time, so set it before `next build`, or pass `--build-arg NEXT_PUBLIC_STRIPE_ENABLED=true` to `docker build`. In production it is the repository variable of the same name (see [One-time setup](#one-time-setup), step 5).

With a test mode key (`sk_test_...`), the Support HopIn tab tells visitors that no real money moves and to pay with the test card 4242 4242 4242 4242. With a live key, demo accounts cannot donate.

### What is recorded

- A checkout that Stripe reports paid (`payment_status` `paid`) is stored once as a `Donation` (the Checkout Session id, the amount in cents and the currency) and makes the user a supporter for good; the rest of their group sees the crown right away.
- Unpaid sessions, such as a delayed payment that has not cleared or an expired checkout, record nothing, and neither do payments on the same Stripe account that the Support HopIn tab did not start (they lack the donor's id in `metadata.userId`).
- Events are deduplicated by id in Redis and the session id is unique, so a redelivered event never records a donation twice; only failures worth a retry, such as the database being unreachable, answer 500.
- Clients only ever see whether a user is a supporter, never what they gave. Donations are kept when an account is deleted, without the link to it.
- After checkout Stripe sends the user back to the page they donated from, with the Support HopIn tab open, which thanks them and waits up to 30 seconds for the webhook to turn on the crown.
