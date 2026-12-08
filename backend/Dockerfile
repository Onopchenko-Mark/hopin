# Production image (local development uses Dockerfile.dev). Migrations are not
# run here: compose.prod.yaml runs them in a one-shot service before the API
# starts.

# Production dependencies and the generated Prisma client
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
COPY prisma.config.js ./
RUN npx prisma generate

FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/generated ./generated
COPY . .
# The code stays root-owned and read-only; only uploaded avatars are written
RUN chown node:node uploads uploads/avatars
USER node
EXPOSE 8080
# Healthy once Postgres and Redis answer too, so a deploy that cannot reach
# them fails instead of going live
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/api/ready || exit 1
# The commit the image was built from, which /api/ready reports (release.yml
# sets it). Last, so a new commit does not invalidate the cached layers.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA
CMD ["node", "server.js"]
