import express from "express";
import cors from "cors";
import helmet from "helmet";
import { authRouter } from "./routes/auth-router.js";
import { userRouter } from "./routes/user-router.js";
import { donationRouter } from "./routes/donation-router.js";
import { webhookRouter } from "./routes/webhook-router.js";
import corsOptions from "./utils/corsOptions.js";
import groupRouter from "./routes/group-router.js";
import { tripRouter } from "./routes/trip-router.js";
import { STRIPE_ENABLED } from "./lib/stripe.js";
import { AVATAR_DIR, AVATAR_URL_PATH } from "./lib/avatars.js";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import redisClient from "./lib/redis.js";

// The commit this build came from (release.yml passes it to the image)
const VERSION = process.env.GIT_SHA || "dev";

// Rejects if the check has not answered within ms: a database that hangs
// must not hang the readiness check with it
const within = (ms, check) =>
  Promise.race([
    check,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("timed out")), ms).unref(),
    ),
  ]);

// Builds the Express app without listening or touching Redis, so tests can
// mount it on their own http server. server.js does the listening.
export function createApp() {
  const app = express();

  // One line per answered request, except the health checks Docker and the
  // uptime monitor make every few seconds
  app.use((req, res, next) => {
    if (req.path === "/api/health" || req.path === "/api/ready") return next();
    const start = performance.now();
    res.on("finish", () => {
      logger.info(
        {
          method: req.method,
          url: req.originalUrl,
          status: res.statusCode,
          ms: Math.round(performance.now() - start),
        },
        "request",
      );
    });
    next();
  });

  // Behind a reverse proxy (nginx in production, TRUST_PROXY=1) req.ip is the
  // client address from the X-Forwarded-For entry the proxy appended, or
  // every client would share the proxy's IP and its rate limits. Without a
  // proxy the header is ignored: a client could put any address in it.
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    app.set(
      "trust proxy",
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: [
            "'self'",
            "'unsafe-inline'",
            "https://fonts.googleapis.com",
          ],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "https:", "blob:"],
          connectSrc: ["'self'"],
          frameSrc: ["'self'"],
          objectSrc: ["'none'"],
          ...(process.env.NODE_ENV === "production" && {
            upgradeInsecureRequests: [],
          }),
        },
      },
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      frameguard: { action: "sameorigin" },
      crossOriginResourcePolicy: { policy: "cross-origin" },
      // Off in development, because it blocks the dev server's cross-origin
      // resources
      crossOriginEmbedderPolicy: process.env.NODE_ENV === "production",
      // Helmet's default HSTS header (one year, subdomains) is kept; browsers
      // ignore it over plain http, so local development is unaffected
    }),
  );

  // Stripe signs the raw body, so the webhook gets it unparsed
  if (STRIPE_ENABLED) {
    app.use(
      "/api/webhooks",
      express.raw({ type: "application/json" }),
      webhookRouter,
    );
  }

  // CORS goes before the body parsers so that their errors (a body over the
  // limit, malformed JSON) still reach the browser instead of showing up as a
  // CORS failure. A full-resolution route of 10,000 points with 24 stops is
  // about 45 KB, so the route endpoint gets more room than the rest of the API.
  app.use(cors(corsOptions));
  app.put("/api/groups/:id/route", express.json({ limit: "512kb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use(express.static("static"));

  // Liveness: the process answers
  app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "Backend service healthy" });
  });
  // Readiness: Postgres and Redis answer too, and which commit is live. The
  // Docker healthcheck, the release smoke test and the uptime check use it.
  app.get("/api/ready", async (req, res) => {
    const [postgres, redis] = await Promise.allSettled([
      within(2000, prisma.$queryRaw`SELECT 1`),
      within(2000, redisClient.ping()),
    ]);
    const ok = postgres.status === "fulfilled" && redis.status === "fulfilled";
    if (!ok) {
      logger.warn(
        { postgres: postgres.reason?.message, redis: redis.reason?.message },
        "Not ready",
      );
    }
    res.status(ok ? 200 : 503).json({
      status: ok ? "ready" : "unavailable",
      postgres: postgres.status === "fulfilled" ? "ok" : "down",
      redis: redis.status === "fulfilled" ? "ok" : "down",
      version: VERSION,
    });
  });
  // Avatars are only ever images (jpeg and gif are names that uploads from
  // before avatars were re-encoded may have). Should a file get there that is
  // not, it must not run as a page on the API origin: other extensions are
  // not served, the browser may not guess another type, and the CSP blocks
  // scripts and gives a document opened from here an opaque origin.
  app.use(
    AVATAR_URL_PATH,
    (req, res, next) =>
      /^\/[\w-]+\.(png|jpe?g|webp|gif)$/i.test(req.path)
        ? next()
        : res.status(404).end(),
    express.static(AVATAR_DIR, {
      index: false,
      setHeaders: (res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      },
    }),
  );

  app.use("/api/groups", groupRouter);
  app.use("/api/trips", tripRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/users", userRouter);
  if (STRIPE_ENABLED) app.use("/api/donations", donationRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
