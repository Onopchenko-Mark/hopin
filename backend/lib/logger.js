import pino from "pino";

// JSON lines on stdout; pipe through `npx pino-pretty` to read them locally.
// LOG_LEVEL picks the level (default info); the test suite runs silent.
export const logger = pino({ level: process.env.LOG_LEVEL || "info" });
