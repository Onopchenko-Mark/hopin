import express from "express";
import cors from "cors";
import helmet from "helmet";
import path from "path";
import { authRouter } from "./routes/auth-router.js";
import { userRouter } from "./routes/user-router.js";
import { subscriptionRouter } from "./routes/subscription-router.js";
// import { fareRouter } from "./routes/fare-router.js";
import { webhookRouter } from "./routes/webhook-router.js";
import corsOptions from "./utils/corsOptions.js";
import groupRouter from "./routes/group-router.js";
import { STRIPE_ENABLED } from "./lib/stripe.js";

// Builds the Express app without listening or touching Redis, so tests can
// mount it on their own http server. server.js does the listening.
export function createApp() {
  const app = express();

  // Security headers with Helmet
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
          imgSrc: [
            "'self'",
            "data:",
            "https:",
            "blob:",
            "http://localhost:8080/uploads/avatars",
          ],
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
      crossOriginEmbedderPolicy: process.env.NODE_ENV === "production", // Disable for development compatibility
      // TODO: Enable hsts when served over https
      // hsts: {
      //   maxAge: 31536000, // 1 year
      //   includeSubDomains: true,
      //   preload: true
      // }
    }),
  );

  // Use raw body parser for webhook endpoint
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

  app.use((req, res, next) => {
    console.log(`[Express] ${req.method} ${req.url}`);
    next();
  });

  app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "Backend service healthy" });
  });
  const avatarDir = path.join(process.cwd(), "uploads/avatars");
  console.log(avatarDir);
  app.use("/uploads/avatars", cors(corsOptions), express.static(avatarDir));

  app.use("/api/groups", groupRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/users", userRouter);
  if (STRIPE_ENABLED) app.use("/api/subscriptions", subscriptionRouter);
  // TODO: uncomment line 71
  // app.use("/api/groups/:groupId/fares", fareRouter);

  // Errors passed to next(), such as a body parser's 413, answer in JSON
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || err.statusCode || 500;
    if (status >= 500)
      console.error(`[Express] ${req.method} ${req.url}:`, err);
    res.status(status).json({
      error:
        status < 500 && err.expose !== false
          ? err.message
          : "Internal server error",
    });
  });

  return app;
}
