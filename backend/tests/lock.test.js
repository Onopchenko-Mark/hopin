import { EventEmitter } from "node:events";
import { describe, expect, test } from "vitest";
import redisClient from "../lib/redis.js";
import { withLock } from "../middleware/lock.js";
import { HttpError } from "../utils/httpError.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Starts one request through withLock with a handler that runs until finish()
// or fail() is called. close() ends the connection the way a client going
// away does. Resolves once the lock has been taken or refused; refused is the
// error passed on to the error handler.
async function request(prefix = "testLock", ttlMs, userId = "user-1") {
  const res = new EventEmitter();
  let finish, fail, entered, refused;
  const started = new Promise((resolve) => (entered = resolve));
  const handler = () =>
    new Promise((resolve, reject) => {
      [finish, fail] = [resolve, reject];
      entered();
    });
  const done = withLock(prefix, handler, ttlMs)(
    { user: { id: userId } },
    res,
    (error) => (refused = error),
  );
  const passed = await Promise.race([
    started.then(() => true),
    done.then(() => false),
  ]);
  return {
    passed,
    refused,
    done,
    finish: () => finish(),
    fail: (error) => fail(error),
    close: () => res.emit("close"),
  };
}

// The release is sent when the handler ends; wait for Redis to apply it
const released = async (key) => {
  for (let i = 0; i < 50 && (await redisClient.exists(key)); i++)
    await sleep(5);
  return !(await redisClient.exists(key));
};

describe("withLock", () => {
  test("a concurrent request gets 409 and leaves the holder's lock alone", async () => {
    const holder = await request();
    expect(holder.passed).toBe(true);

    for (let i = 0; i < 3; i++) {
      const other = await request();
      expect(other.passed).toBe(false);
      expect(other.refused).toBeInstanceOf(HttpError);
      expect(other.refused.status).toBe(409);
    }
    expect(await redisClient.exists("testLock:user-1")).toBe(1);

    holder.finish();
    await holder.done;
    expect(await released("testLock:user-1")).toBe(true);
    (await request()).finish();
  });

  test("other users are not blocked", async () => {
    const one = await request("testLock", undefined, "user-1");
    const two = await request("testLock", undefined, "user-2");
    expect([one.passed, two.passed]).toEqual([true, true]);
    one.finish();
    two.finish();
  });

  test("the lock is held after the connection closes until the handler finishes", async () => {
    const holder = await request();
    holder.close();
    await sleep(20);
    expect(await redisClient.exists("testLock:user-1")).toBe(1);
    expect((await request()).refused?.status).toBe(409);

    holder.finish();
    await holder.done;
    expect(await released("testLock:user-1")).toBe(true);
  });

  test("a handler that throws releases the lock", async () => {
    const holder = await request();
    const error = new Error("boom");
    holder.fail(error);
    await expect(holder.done).rejects.toBe(error);
    expect(await released("testLock:user-1")).toBe(true);
  });

  test("a request whose lock expired cannot release the next holder's", async () => {
    const slow = await request("testLock", 50);
    await sleep(100);
    const next = await request();
    expect(next.passed).toBe(true);

    slow.finish();
    await slow.done;
    await sleep(50);
    expect(await redisClient.exists("testLock:user-1")).toBe(1);
    expect((await request()).refused?.status).toBe(409);
    next.finish();
  });
});
