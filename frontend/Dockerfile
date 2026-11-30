FROM node:24-alpine
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
COPY .env .env

# NEXT_PUBLIC_ values are inlined at build time. Pass
# --build-arg NEXT_PUBLIC_STRIPE_ENABLED=true to turn Stripe on; when the arg
# is not given, the value from .env (or the default, off) is used.
ARG NEXT_PUBLIC_STRIPE_ENABLED

# Build the Next.js app.
RUN npm run build
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
