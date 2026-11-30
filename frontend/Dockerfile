FROM node:24-alpine
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Next.js inlines NEXT_PUBLIC_ values into the bundle at build time, so they
# are build args. Server-side secrets (NEXTAUTH_SECRET, GOOGLE_CLIENT_SECRET,
# ...) are read at runtime and must be passed to the container, not the build.
ARG NEXT_PUBLIC_SERVER_URI
ARG NEXT_PUBLIC_MAPBOX_TOKEN
ARG NEXT_PUBLIC_STRIPE_ENABLED

ENV NODE_ENV=production
RUN npm run build
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
