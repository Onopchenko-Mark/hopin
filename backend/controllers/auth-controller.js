import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { broadcastUserUpdate } from "../lib/groups.js";
import { invalidateJWT, revokeUserTokens, signJWT } from "../utils/jwt.js";
import {
  disconnectToken,
  disconnectUser,
  io,
  userRoom,
} from "../lib/socket.js";
import { SocketEvents } from "../lib/socket-events.js";
import bcrypt from "bcrypt";
import {
  consumeFailedAttempts,
  resetFailAttempts,
  checkRateLimit,
  tooManyRequests,
} from "../middleware/rate-limit.js";
import { clientKey } from "../lib/client-key.js";
import {
  emailSchema,
  nameSchema,
  toNameChars,
} from "../utils/validateInput.js";
import { v4 as uuidv4 } from "uuid";
import { OAuth2Client } from "google-auth-library";
import { logger } from "../lib/logger.js";
import { userColor } from "../lib/accounts.js";
import { MAX_DEMOS_PER_CLIENT, createDemo, endDemo } from "../lib/demo.js";

const googleClient = new OAuth2Client();

// A Google name may hold any character, so keep those a name may have and,
// if none are left, fall back to the email's local part
const nameFromGoogle = (name, email) => {
  const usable = (value) => nameSchema.safeParse(toNameChars(value)).data;
  return usable(name) ?? usable(email.split("@")[0]) ?? "HopIn user";
};

// Google authentication. The NextAuth server forwards the ID token Google
// issued; the identity comes only from its verified payload, never from the
// request body. A verified Google email signs in to (links) an existing
// account with that email, or creates one. Nothing proved that whoever
// signed up with a password owns the email, so the first such link removes
// the password and signs out every session the account had.
export async function googleAuth(req, res) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(401).json({ error: "Google sign-in is not configured" });
  }

  let payload;
  try {
    // Without an audience verifyIdToken would accept any Google client's token
    const ticket = await googleClient.verifyIdToken({
      idToken: req.body?.idToken,
      audience: clientId,
    });
    payload = ticket.getPayload();
    if (payload?.email_verified !== true) throw new Error("Email not verified");
  } catch {
    await consumeFailedAttempts(req);
    return res.status(401).json({ error: "Invalid Google ID token" });
  }

  try {
    const email = emailSchema.safeParse(payload.email).data;
    if (!email) {
      return res
        .status(400)
        .json({ error: "The Google account has no usable email" });
    }
    const name = nameFromGoogle(payload.name, email);

    const id = uuidv4(); // Generate a unique ID for the user

    // Keep the name of an existing account
    const user = await prisma.user.upsert({
      where: { email },
      create: { id, email, name, color: userColor(id), emailVerified: true },
      update: {},
      select: { id: true, email: true },
    });
    // Before signing, so the new token is not revoked with the old ones
    const { count: claimed } = await prisma.user.updateMany({
      where: { id: user.id, emailVerified: false },
      data: { password: null, emailVerified: true },
    });
    if (claimed > 0) {
      await revokeUserTokens(user.id);
      disconnectUser(user.id);
    }

    // Generate a JWT token for the user
    const token = await signJWT(user.id, user.email);

    await resetFailAttempts(req);

    res.status(200).json({
      id: user.id,
      accessToken: token,
    });
  } catch (error) {
    await consumeFailedAttempts(req);
    logger.error({ err: error }, "Error in Google authentication");
    return res.status(500).json({ error: "Internal server error" });
  }
}

// User signup. The route has validated and normalized the body. Every
// attempt counts toward the route's rate limit, not only failures, so the
// answer cannot be used to test many emails or create many accounts.
export async function signup(req, res) {
  try {
    if (await checkRateLimit(req, res)) return;
    const { name, email, password } = req.body;

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res
        .status(409)
        .json({ error: "An account with this email already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const id = uuidv4();
    await prisma.user.create({
      data: {
        id,
        email,
        password: hashedPassword,
        name,
        color: userColor(id),
      },
    });

    // Do not generate the token here, as the user is not logged in yet.
    // Instead, the user will log in immediately after signing up.

    await resetFailAttempts(req);

    res.status(201).json({
      message: "User created successfully",
      user: { email, name },
    });
  } catch (error) {
    // Two sign-ups with the same email at once: the second one hits the
    // unique index
    if (error?.code === "P2002") {
      return res
        .status(409)
        .json({ error: "An account with this email already exists" });
    }
    logger.error({ err: error }, "Signup error");
    return res.status(500).json({ error: "Internal server error" });
  }
}

// Same cost as the hashes signup stores
const DUMMY_HASH = bcrypt.hashSync("no account has this password", 10);

// User signin. The route has validated the body and lowercased the email.
export async function signin(req, res) {
  const { email, password } = req.body;

  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, password: true },
    });
    // An unknown email (or a Google-only account) is compared with a dummy
    // hash, so the answer takes as long as for a wrong password and its
    // timing does not tell which emails have an account
    const matches = await bcrypt.compare(
      password,
      user?.password ?? DUMMY_HASH,
    );
    if (!user?.password || !matches) {
      if (await checkRateLimit(req, res)) return;
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const token = await signJWT(user.id, user.email);

    await resetFailAttempts(req);

    return res.json({
      id: user.id,
      accessToken: token,
    });
  } catch (error) {
    logger.error({ err: error }, "Signin error");
    return res.status(500).json({ error: "Internal server error" });
  }
}

// Starts a demo and signs its visitor in, answering like signin. Every demo
// counts toward the route's rate limit, not only failures.
export async function startDemo(req, res) {
  try {
    if (await checkRateLimit(req, res)) return;
    const { visitor, refused, retryAt } = await createDemo(clientKey(req.ip));
    if (refused === "full") {
      return res.status(503).json({
        error:
          "Too many people are trying the demo right now. Please try again later.",
      });
    }
    if (refused === "client") {
      return tooManyRequests(
        res,
        retryAt - Date.now(),
        `You already have ${MAX_DEMOS_PER_CLIENT} demos running. Sign out of one, or try again later.`,
      );
    }
    const { id, email, demoExpiresAt } = visitor;
    const token = await signJWT(id, email, { demoExpiresAt });
    return res.status(201).json({ id, accessToken: token, demoExpiresAt });
  } catch (error) {
    logger.error({ err: error }, "Error starting a demo");
    return res.status(500).json({ error: "Internal server error" });
  }
}

// Get current user info (authenticated)
export async function getCurrentUser(req, res) {
  const userId = req.user.id;

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        color: true,
        avatar: true,
        isSupporter: true,
        demoExpiresAt: true,
      },
    });

    if (!user) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }

    await resetFailAttempts(req);

    return res.json(user);
  } catch (err) {
    logger.error({ err: err }, "Error fetching user");
    await consumeFailedAttempts(req);
    return res.status(500).json({ error: "Internal server error" });
  }
}

// User signout. The last position is forgotten as well, and the group told
// so their maps drop the marker. That happens after the token is revoked, so
// a position update sent with it can no longer arrive afterwards. A demo
// visitor cannot sign in again, so their demo is deleted right away instead.
// Other tabs on the same token are told it was a sign-out, not an expiry,
// and the user's other signed-in devices are asked to send their position
// again.
export async function signout(req, res) {
  try {
    // Get the JWT token from the request
    const token = req.headers.authorization?.split(" ")[1];

    if (token) {
      await invalidateJWT(token);
      await disconnectToken(token, SocketEvents.SIGNED_OUT);
    }

    if (req.user.demo) {
      await endDemo(req.user.id);
    } else {
      await prisma.user.updateMany({
        where: { id: req.user.id },
        data: { location: Prisma.DbNull },
      });
      await broadcastUserUpdate(req.user.id, "locationUpdate");
      io.to(userRoom(req.user.id)).emit(SocketEvents.RESEND_LOCATION);
    }

    // Set cache control headers to prevent caching of authenticated pages
    res.set({
      "Cache-Control": "no-cache, no-store, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
    });

    await resetFailAttempts(req);

    return res.json({
      message: "Signed out successfully",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error({ err: error }, "Signout error");
    await consumeFailedAttempts(req);
    return res.status(500).json({
      error: "Failed to process signout",
    });
  }
}

// Validate token
export async function validateToken(req, res) {
  await resetFailAttempts(req);
  return res.json({ valid: true, user: req.user });
}
