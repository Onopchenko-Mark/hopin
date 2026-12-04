import { randomUUID } from "node:crypto";
import { Prisma, prisma } from "../lib/prisma.js";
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
  markFailed,
  resetFailAttempts,
  tooManyRequests,
} from "../middleware/rate-limit.js";
import { parseBearer } from "../middleware/auth.js";
import { clientKey } from "../lib/client-key.js";
import {
  emailSchema,
  nameSchema,
  toNameChars,
} from "../utils/validateInput.js";
import { OAuth2Client } from "google-auth-library";
import { HttpError } from "../utils/httpError.js";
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
  if (!clientId) throw new HttpError(401, "Google sign-in is not configured");

  let payload;
  try {
    // Without an audience verifyIdToken would accept any Google client's token
    const ticket = await googleClient.verifyIdToken({
      idToken: req.body.idToken,
      audience: clientId,
    });
    payload = ticket.getPayload();
    if (payload?.email_verified !== true) throw new Error("Email not verified");
  } catch {
    markFailed(req);
    throw new HttpError(401, "Invalid Google ID token");
  }

  const email = emailSchema.safeParse(payload.email).data;
  if (!email)
    throw new HttpError(400, "The Google account has no usable email");
  const name = nameFromGoogle(payload.name, email);
  const id = randomUUID();

  // An existing account keeps its name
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

  const token = await signJWT(user.id, user.email);
  await resetFailAttempts(req);
  res.status(200).json({ id: user.id, accessToken: token });
}

const EMAIL_TAKEN = "An account with this email already exists";

// The route has validated and normalized the body. Every attempt counts
// toward the route's rate limit, not only failures, so the answer cannot be
// used to test many emails or create many accounts. No token is issued: the
// client signs in right after.
export async function signup(req, res) {
  markFailed(req);
  const { name, email, password } = req.body;

  if (await prisma.user.findUnique({ where: { email } })) {
    throw new HttpError(409, EMAIL_TAKEN);
  }
  const hashedPassword = await bcrypt.hash(password, 10);
  const id = randomUUID();
  await prisma.user
    .create({
      data: { id, email, password: hashedPassword, name, color: userColor(id) },
    })
    .catch((error) => {
      // A parallel sign-up with the same email hits the unique index
      throw error?.code === "P2002" ? new HttpError(409, EMAIL_TAKEN) : error;
    });

  await resetFailAttempts(req);
  res.status(201).json({
    message: "User created successfully",
    user: { email, name },
  });
}

// Same cost as the hashes signup stores
const DUMMY_HASH = bcrypt.hashSync("no account has this password", 10);

// The route has validated the body and lowercased the email
export async function signin(req, res) {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, password: true },
  });
  // An unknown email (or a Google-only account) is compared with a dummy
  // hash, because the answer's timing must not tell which emails exist
  const matches = await bcrypt.compare(password, user?.password ?? DUMMY_HASH);
  if (!user?.password || !matches) {
    markFailed(req);
    throw new HttpError(401, "Invalid email or password");
  }

  const token = await signJWT(user.id, user.email);
  await resetFailAttempts(req);
  res.json({ id: user.id, accessToken: token });
}

// Starts a demo and signs its visitor in, answering like signin. Every demo
// counts toward the route's rate limit, not only failures.
export async function startDemo(req, res) {
  markFailed(req);
  const { visitor, refused, retryAt } = await createDemo(clientKey(req.ip));
  if (refused === "full") {
    throw new HttpError(
      503,
      "Too many people are trying the demo right now. Please try again later.",
    );
  }
  if (refused === "client") {
    throw tooManyRequests(
      retryAt - Date.now(),
      `You already have ${MAX_DEMOS_PER_CLIENT} demos running. Sign out of one, or try again later.`,
    );
  }
  const { id, email, demoExpiresAt } = visitor;
  const token = await signJWT(id, email, { demoExpiresAt });
  res.status(201).json({ id, accessToken: token, demoExpiresAt });
}

export async function getCurrentUser(req, res) {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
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
  if (!user) throw new HttpError(404, "User not found");
  res.json(user);
}

// Revokes the token first, so a position update sent with it cannot arrive
// after the position is forgotten; the group is told so their maps drop the
// marker. A demo visitor cannot sign in again, so their demo is deleted
// instead. Other tabs on the same token hear it was a sign-out, not an
// expiry, and the user's other devices are asked to send their position
// again.
export async function signout(req, res) {
  const token = parseBearer(req.headers.authorization);
  await invalidateJWT(token);
  await disconnectToken(token, SocketEvents.SIGNED_OUT);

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

  res.set({
    "Cache-Control": "no-cache, no-store, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });
  res.json({
    message: "Signed out successfully",
    timestamp: new Date().toISOString(),
  });
}

export function validateToken(req, res) {
  res.json({ valid: true, user: req.user });
}
