# HopIn

[![Release](https://github.com/Onopchenko-Mark/hopin/actions/workflows/release.yml/badge.svg)](https://github.com/Onopchenko-Mark/hopin/actions/workflows/release.yml)

A carpool planner. A group shares one live map, the driver gets one route past every pickup and drop-off, and the fuel cost of each trip is split by who was in the car.

**Live: https://gohopin.dev - press Try the demo (no sign-up; the demo deletes itself after 24 hours)**

![The demo group in Toronto: a stop is dragged to a new place in the route, the route is updated, the trip starts, and the finish dialog shows each rider's share](docs/media/demo.gif)

## Features

- **Live group map.** People join a group with a code and see each other and the driver on one map. Positions, routes and membership changes reach everyone over Socket.IO.
- **One route past every pickup.** The driver gets Mapbox directions through each rider's pickup and drop-off, and can drag the stops into a different order.
- **Trips with a per-leg fare split.** The fuel cost of each leg is shared by whoever was aboard, the driver included; extras such as parking are shared equally. Riders mark their share paid and the driver confirms it.
- **Group ownership.** The owner removes members and replaces the join code. An owner who leaves hands the group to another member or deletes it.
- **Sign in with Google or with an email and password.**
- **One-click demo.** A temporary visitor account that drives a ready-made group of three simulated riders in Toronto, with a planned route and a past trip. It is deleted after 24 hours, or at once when the visitor ends it.
- **Optional donation.** Stripe Checkout in test mode. A donation adds a supporter crown to the donor's marker and name and unlocks nothing; every feature is free.
- **Phone layout and dark mode.**

| The split of a finished trip                                                                                              | On a phone                                                                            |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| <img src="docs/media/fare-split.png" alt="Trip detail: the last leg, a parking extra and each rider's share" width="560"> | <img src="docs/media/phone.png" alt="The group map and route on a phone" width="200"> |

## Stack

| Layer    | Technology                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript 6, Tailwind CSS 4, Zustand 5, Mapbox GL JS 3, dnd-kit |
| Auth     | NextAuth 4 (Google OAuth, email and password), JWTs issued and revoked by the API                   |
| Backend  | Node.js 24, Express 5, Socket.IO 4, Prisma 7, zod 4                                                 |
| Data     | PostgreSQL 17, Redis 8 (token ids, rate limits, locks)                                              |
| Payments | Stripe Checkout, test mode                                                                          |
| Tests    | Vitest 5, Supertest, Testing Library, Playwright                                                    |
| Delivery | Docker Compose, GitHub Actions, GHCR, nginx-proxy with Let's Encrypt, AWS Lightsail                 |

## Architecture

```mermaid
flowchart TB
  browser([Browser])
  mapbox[Mapbox APIs]
  subgraph gh["GitHub"]
    actions["Actions: CI, image builds, deploy"]
    ghcr[("GHCR")]
  end
  subgraph vm["AWS Lightsail VM"]
    proxy["nginx-proxy + Let's Encrypt"]
    next["Next.js + NextAuth"]
    api["Express: REST + Socket.IO"]
    pg[("PostgreSQL")]
    redis[("Redis")]
  end
  browser -->|HTTPS, WebSocket| proxy
  browser -.->|tiles, search, directions| mapbox
  proxy -->|gohopin.dev| next
  proxy -->|api.gohopin.dev| api
  next -->|sign-in, token checks| api
  api --> pg
  api --> redis
  actions -->|push images| ghcr
  actions -->|deploy over SSH| vm
  ghcr -.->|pull images| vm
```

Changes are written through the REST API, then broadcast to the group's Socket.IO room; the only message a client sends over the socket is the driver's compass heading. The server alone decides which room a socket is in, from the database.

## Engineering highlights

- **Tests:** 581 backend tests against real Postgres and Redis (95% statement coverage), 547 frontend unit and component tests, and 5 Playwright tests that drive both production images in a browser.
- **CI:** four jobs on every push and pull request (backend, frontend, Docker builds, end-to-end), with ESLint at zero warnings, Prettier, `tsc`, and a check that the Prisma schema matches its migrations.
- **Branch rule:** `main` accepts only commits that have already passed the backend, frontend, Docker and end-to-end jobs.
- **Dependencies:** `npm audit` reports 0 advisories in all three packages (December 2026), and a high or critical one fails CI. Dependabot opens grouped updates weekly. Every GitHub Action is pinned to a commit SHA and Docker base images to a digest.
- **Release:** a push to `main` reruns CI, builds both images, pushes them to GHCR and deploys over SSH with a pinned host key, then waits for the API to report the new commit as ready.
- **Rollback:** if the new version does not come up healthy, the deploy script restarts the previous images and fails the job. Migrations are additive, so the previous version runs on the new schema.
- **Operations:** each deploy checks that the app loads and the API is ready (Postgres and Redis), and a scheduled workflow repeats the check on a 30-minute schedule that GitHub runs best-effort (often hours apart). A nightly job backs up the database and avatars and keeps 14 days.
- **Browser security:** a Content-Security-Policy with a fresh nonce per page and `strict-dynamic` (no `unsafe-inline` scripts), `frame-ancestors 'none'`, HSTS and `nosniff`.
- **Auth:** the server verifies Google ID tokens (audience and verified email). Every API token has an id in Redis, so sign-out and account deletion revoke it at once, for REST and sockets alike.
- **Concurrency:** group changes run in transactions that lock rows in one order (the group, then its members), so parallel joins, leaves and account deletions do not deadlock. The tests run them against each other.
- **Rate limiting:** Redis-backed limits per IP and per account. A request reserves its attempt before it runs, so parallel guesses get no more tries than sequential ones. On top of that, every API request except the health checks and CORS preflights counts toward an in-memory limit of 600 a minute per client address.
- **Stripe webhook:** the signature is checked against the raw body, events are deduplicated by id in Redis, and a Checkout Session can be stored only once, so a redelivered event records nothing twice.
- **Fare math:** shares are whole cents. Riders' shares are rounded down and the driver absorbs the remainder, so the shares always add up to the total.

## Run locally

You need Docker with Compose 2.24 or later and a free [Mapbox access token](https://account.mapbox.com/access-tokens/).

```bash
git clone https://github.com/Onopchenko-Mark/hopin.git
cd hopin
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# edit frontend/.env and set NEXT_PUBLIC_MAPBOX_TOKEN
docker compose up --build
```

Open http://localhost:3000 and sign up with an email and password, or press Try the demo. Every other setting has a working local default, described in the two `.env.example` files. [Google sign-in](docs/DEPLOY.md#google-sign-in) and [Stripe donations](docs/DEPLOY.md#stripe-donations) are optional and off by default.

- **Busy ports:** set `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_PORT` or `REDIS_PORT` (defaults 3000, 8080, 5432, 6379), for example `FRONTEND_PORT=13000 BACKEND_PORT=18080 docker compose up --build`. Compose derives the URLs the apps need from these, so the `.env` files stay as they are.
- **Hot reload:** `docker compose up --build --watch` syncs edits in `backend/` and `frontend/` into the running containers.
- **Reset:** `docker compose down -v` stops everything and deletes the database and uploaded avatar volumes. Do this too if Postgres refuses to start because an older volume was created by a different major version.
- **Without Docker for the apps:** use Node 24 (`nvm use` reads `.nvmrc`), start only the databases with `docker compose up -d postgres cache`, then run `npm ci` and `npm run dev` in `backend/` and `frontend/` (the backend also needs `npx prisma migrate deploy` once). npm 11 skips dependency install scripts, so after `npm ci` in `backend/` run `npm rebuild bcrypt @prisma/engines prisma`, then `npm run build` to generate the Prisma client into `backend/generated/`.

## Tests

With the dependencies installed (see "Without Docker for the apps" above):

```bash
cd backend
npm run test:db   # starts Postgres and Redis with Docker
npm test          # Vitest, Supertest and socket.io-client

cd ../frontend
npm test          # Vitest, jsdom and Testing Library; needs no backend
```

The backend suite uses its own database (`hopin_test`) and Redis database 1, so development data is left alone. The Playwright tests in `e2e/` run against both production images. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) has the details, the end-to-end setup and what CI runs.

## Deployment

Production is `compose.prod.yaml` on one AWS Lightsail VM behind nginx-proxy. Every push to `main` that changes more than Markdown is built, published and deployed by `.github/workflows/release.yml`. [docs/DEPLOY.md](docs/DEPLOY.md) is the runbook: the release pipeline, one-time server setup, rollback, backups and restore, and the Google and Stripe settings.

## Origin and my role

HopIn started in summer 2025 as a three-person team project for CSCC09 (Programming on the Web) at the University of Toronto Scarborough, built with Jane Low and Julia Park. The original prototype is as much theirs as mine. Jane set up the Next.js and Express apps, sign-in, the phone layout and the course deployment. Julia built user profiles, the Stripe subscription of that version and its rate limiting. I built the Mapbox map, route creation with live rerouting, groups, and real-time location sharing over Socket.IO. The [2025 course demo video](https://youtu.be/3_uhRK9SMtQ) shows that original version.

In late 2026 I rebuilt and extended it on my own: the backend hardening (authentication, socket rooms, transactions, rate limits), trips and fare splitting, demo accounts, server-side Google sign-in verification, Stripe donations in place of the subscription, the three test suites, CI/CD and the production deployment. `git blame` dates about 90% of the lines on `main` to that rebuild. The 2026 rebuild was done with AI coding agents under my direction, with every change reviewed, tested and gated by CI.

## License

MIT. See [LICENSE](LICENSE).
