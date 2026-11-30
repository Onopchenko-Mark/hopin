import { PrismaClient } from "@prisma/client";

const globalForPrisma = global;

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    // Every query is logged in development only
    log: process.env.NODE_ENV === "development" ? ["query"] : [],
    // Never load the password hash unless a query asks for it explicitly
    omit: { user: { password: true } },
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

// What group members see of each other, in REST responses and socket
// broadcasts alike: no email or account timestamps
export const memberSelect = {
  id: true,
  name: true,
  avatar: true,
  location: true,
  color: true,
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
};
