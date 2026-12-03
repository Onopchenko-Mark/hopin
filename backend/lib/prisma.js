import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";
import { logger } from "./logger.js";

export { Prisma } from "../generated/prisma/client.ts";

const globalForPrisma = global;

const createClient = () => {
  // Every query is logged at LOG_LEVEL=debug
  const debug = logger.isLevelEnabled("debug");
  const client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      // Like Prisma 6, give up on a connection after 10 seconds instead of
      // waiting forever
      connectionTimeoutMillis: 10_000,
    }),
    log: debug ? [{ emit: "event", level: "query" }] : [],
    // Never load the password hash unless a query asks for it explicitly
    omit: { user: { password: true } },
  });
  if (debug) {
    client.$on("query", ({ query, duration }) =>
      logger.debug({ query, ms: duration }, "query"),
    );
  }
  return client;
};

export const prisma = globalForPrisma.prisma || createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

// What group members see of each other, in REST responses and socket
// broadcasts alike: no email or account timestamps, and of donations only
// whether there was one
export const memberSelect = {
  id: true,
  name: true,
  avatar: true,
  location: true,
  color: true,
  isSupporter: true,
  destination: {
    select: {
      id: true,
      name: true,
      address: true,
      location: true,
    },
  },
  joinedGroupAt: true,
};

// What a user sees of their own account
export const userSafeSelect = {
  ...memberSelect,
  email: true,
  createdAt: true,
  updatedAt: true,
  groupId: true,
  demoExpiresAt: true,
};
