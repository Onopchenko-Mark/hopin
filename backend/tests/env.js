// Environment for the Vitest suite. The databases come from TEST_DATABASE_URL
// and TEST_REDIS_URL; the defaults match `docker compose up -d postgres cache`.
// The test database is dropped and recreated on every run and Redis is
// flushed between tests, so never point these at data you want to keep:
// global-setup.js refuses a database whose name does not end in _test and
// Redis database 0.
export const testEnv = {
  NODE_ENV: "test",
  DATABASE_URL:
    process.env.TEST_DATABASE_URL ||
    "postgresql://hopin:hopin@localhost:5432/hopin_test",
  REDIS_URL: process.env.TEST_REDIS_URL || "redis://localhost:6379/1",
  JWT_SECRET: "test-secret",
  CLIENT_URI: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
  STRIPE_ENABLED: "false",
  // LOG_LEVEL=debug npm test shows the server's logs
  LOG_LEVEL: process.env.LOG_LEVEL || "silent",
  // As in production, so tests can pick a client address with
  // X-Forwarded-For
  TRUST_PROXY: "1",
};
