# Production image (local development uses Dockerfile.dev). Migrations are not
# run here: compose.prod.yaml runs them in a one-shot service before the API
# starts.

# Production dependencies and the generated Prisma client
FROM node:25-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
COPY prisma.config.js ./
RUN npx prisma generate

FROM node:25-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/generated ./generated
COPY . .
# The code stays root-owned and read-only; only uploaded avatars are written
RUN chown node:node uploads uploads/avatars
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "server.js"]
