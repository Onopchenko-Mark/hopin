# Stage 1: Build
FROM node:24-alpine3.21 AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN npx prisma generate

# Stage 2: Runtime
FROM node:24-alpine3.21

WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app /app

EXPOSE 8080

CMD ["sh", "-c", "npx prisma migrate deploy && npx prisma db seed && npm start"]