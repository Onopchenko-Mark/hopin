import { afterAll, beforeEach } from "vitest";
import { prisma } from "../lib/prisma.js";
import redisClient, { connectRedis } from "../lib/redis.js";

await connectRedis();

// Every test starts from empty tables and an empty Redis db.
beforeEach(async () => {
  const tables = await prisma.$queryRaw`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map(({ tablename }) => `"${tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
  await redisClient.flushDb();
});

afterAll(async () => {
  await redisClient.close();
  await prisma.$disconnect();
});
