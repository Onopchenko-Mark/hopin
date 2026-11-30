import { EventEmitter } from "node:events";
import { describe, expect, test } from "vitest";
import redisClient from "../lib/redis.js";
import { createLock } from "../middleware/lock.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs the lock middleware for one request. finish() and close() end the
// response the way Express does.
async function request(lock, userId = "user-1") {
  const res = new EventEmitter();
  res.status = (code) => Object.assign(res, { statusCode: code });
  res.json = (body) => {
    res.body = body;
    res.emit("finish");
    return res;
  };
  let passed = false;
  await lock({ user: { id: userId } }, res, () => (passed = true));
  return {
    passed,
    res,
    finish: () => res.emit("finish"),
    close: () => res.emit("close"),
  };
}

// The release is sent when the response ends; wait for Redis to apply it
const released = async (key) => {
  for (let i = 0; i < 50 && (await redisClient.exists(key)); i++)
    await sleep(5);
  return !(await redisClient.exists(key));
};

describe("createLock", () => {
  test("a concurrent request gets 409 and leaves the holder's lock alone", async () => {
    const lock = createLock("testLock");
    const holder = await request(lock);
    expect(holder.passed).toBe(true);

    for (let i = 0; i < 3; i++) {
      const other = await request(lock);
      expect(other.passed).toBe(false);
      expect(other.res.statusCode).toBe(409);
      expect(other.res.body).toEqual({ error: expect.any(String) });
    }
    expect(await redisClient.exists("testLock:user-1")).toBe(1);

    holder.finish();
    expect(await released("testLock:user-1")).toBe(true);
    expect((await request(lock)).passed).toBe(true);
  });

  test("other users are not blocked", async () => {
    const lock = createLock("testLock");
    expect((await request(lock, "user-1")).passed).toBe(true);
    expect((await request(lock, "user-2")).passed).toBe(true);
  });

  test("a closed connection releases the lock too", async () => {
    const lock = createLock("testLock");
    (await request(lock)).close();
    expect(await released("testLock:user-1")).toBe(true);
  });

  test("a request whose lock expired cannot release the next holder's", async () => {
    const slow = await request(createLock("testLock", 50));
    await sleep(100);
    const lock = createLock("testLock");
    const next = await request(lock);
    expect(next.passed).toBe(true);

    slow.finish();
    await sleep(50);
    expect(await redisClient.exists("testLock:user-1")).toBe(1);
    expect((await request(lock)).res.statusCode).toBe(409);
  });
});
