# Production image (local development uses Dockerfile.dev). The build emits
# Next.js's standalone server, which carries only the files it needs at
# runtime, so the final stage needs no npm install.

FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Next.js inlines NEXT_PUBLIC_ values into the bundle at build time, so they
# are build args. Server-side secrets (NEXTAUTH_SECRET, GOOGLE_CLIENT_SECRET,
# ...) are read at runtime and must be passed to the container, not the build.
ARG NEXT_PUBLIC_SERVER_URI
ARG NEXT_PUBLIC_MAPBOX_TOKEN
ARG NEXT_PUBLIC_STRIPE_ENABLED
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# The code stays root-owned and read-only; Next.js writes only its cache
RUN mkdir .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/api/auth/providers || exit 1
CMD ["node", "server.js"]
