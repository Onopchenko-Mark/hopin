import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { stripe } from "../lib/stripe.js";
import { MAX_GROUP_SIZE } from "../lib/groups.js";
import { sweepDemos } from "../lib/demo.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import {
  connectSocket,
  createUser,
  startServer,
  joinCodeOf,
} from "./helpers.js";

// lib/stripe.js reads the flag when it is first imported, and every test file
// gets its own module registry, so this file alone runs with Stripe on.
// vi.hoisted and vi.mock run before the imports above.
const WEBHOOK_SECRET = vi.hoisted(() => {
  const secret = "whsec_test";
  Object.assign(process.env, {
    STRIPE_ENABLED: "true",
    STRIPE_SKEY: "sk_test_dummy",
    STRIPE_WEBHOOK_SIGNING_SECRET: secret,
  });
  return secret;
});

// The real SDK, so signatures are really checked, but pointed at a closed
// local port: a call no test stubbed fails instead of reaching Stripe
vi.mock("stripe", async (importOriginal) => {
  const { default: Stripe } = await importOriginal();
  return {
    default: function (key) {
      return new Stripe(key, {
        host: "127.0.0.1",
        port: 9,
        protocol: "http",
        maxNetworkRetries: 0,
      });
    },
  };
});

let srv;
const sockets = [];
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => {
  sockets.splice(0).forEach((s) => s.close());
  vi.restoreAllMocks();
});
afterAll(() => srv.close());

const as = (token) =>
  new Proxy(
    {},
    {
      get: (_, method) => (url) =>
        request(srv.server)
          [method](url)
          .set("Authorization", `Bearer ${token}`),
    },
  );

const users = (n) => Promise.all(Array.from({ length: n }, () => createUser()));

const join = async (u, groupId) =>
  as(u.token).post(`/api/groups/${await joinCodeOf(groupId)}/join`);

// A group owned by owner with the given members in it
const makeGroup = async (owner, ...members) => {
  const { body } = await as(owner.token).post("/api/groups");
  for (const m of members) expect((await join(m, body.id)).status).toBe(200);
  return body.id;
};

const isSupporter = async (u) =>
  (
    await prisma.user.findUnique({
      where: { id: u.user.id },
      select: { isSupporter: true },
    })
  ).isSupporter;

test("POST /api/donations/checkout without a token is 401", async () => {
  const res = await request(srv.server).post("/api/donations/checkout");
  expect(res.status).toBe(401);
  expect(res.body).toEqual({ error: "Authentication required" });
});

test("the donation options name the amounts and Stripe's test mode", async () => {
  const res = await request(srv.server).get("/api/donations/options");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    amounts: [300, 500, 1000],
    currency: "cad",
    testMode: true,
  });
});

describe("nothing is paywalled", () => {
  test(`a group grows past 4 members, up to ${MAX_GROUP_SIZE}, without anyone donating`, async () => {
    const [owner, ...rest] = await users(MAX_GROUP_SIZE + 1);
    const groupId = await makeGroup(owner, ...rest.slice(0, -1));
    const group = await as(owner.token).get(`/api/groups/${groupId}`);
    expect(group.body.members).toHaveLength(MAX_GROUP_SIZE);
    expect(group.body).not.toHaveProperty("capacity");

    const res = await join(rest.at(-1), groupId);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "This group is full" });
  });

  test("the subscription routes are gone", async () => {
    const [a] = await users(1);
    for (const [method, path] of [
      ["post", "/api/subscriptions/checkout-subscription"],
      ["post", "/api/subscriptions/create-portal-session"],
      ["get", `/api/users/${a.user.id}/subscription-status`],
    ]) {
      expect((await as(a.token)[method](path)).status, path).toBe(404);
    }
  });
});

describe("checkout", () => {
  const checkout = (u, body) =>
    as(u.token).post("/api/donations/checkout").send(body);

  test.each([
    [{ amount: 0 }],
    [{ amount: 1 }],
    [{ amount: 400 }],
    [{ amount: -500 }],
    [{ amount: 500.5 }],
    [{ amount: 100000 }],
    [{ amount: "500" }],
    [{}],
    [{ amount: 500, currency: "usd" }],
    // Anything but the app's own pages a donation starts from
    ...[
      "https://evil.example",
      "//evil.example",
      "/home/",
      "/home?x=1",
      "/home#x",
      "/group/../home",
      "/group/ABCD-EFG2/../..",
      "/group/",
      "/group/AB_C",
      "/group/%2e%2e",
      "/group/0b5c3f9e-6a1d-4c8e-9f2a-7d3e1b4c5a6f0",
      "/account",
      "home",
      "/home\n",
      "",
      42,
    ].map((returnTo) => [{ amount: 500, returnTo }]),
  ])("%j is a 400 and never reaches Stripe", async (body) => {
    const create = vi.spyOn(stripe.checkout.sessions, "create");
    const a = await createUser();
    const res = await checkout(a, body);
    expect(res.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  test.each([300, 500, 1000])(
    "a donation of %i cents opens a one-time Checkout for the caller",
    async (amount) => {
      const create = vi
        .spyOn(stripe.checkout.sessions, "create")
        .mockResolvedValue({
          id: "cs_1",
          url: "https://checkout.example/cs_1",
        });
      const a = await createUser();

      const res = await checkout(a, { amount });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ url: "https://checkout.example/cs_1" });
      const [params] = create.mock.calls[0];
      expect(params).toMatchObject({
        mode: "payment",
        client_reference_id: a.user.id,
        metadata: { userId: a.user.id },
        customer_creation: "if_required",
        line_items: [
          {
            quantity: 1,
            price_data: { currency: "cad", unit_amount: amount },
          },
        ],
        success_url:
          "http://localhost:3000/home?account=donate&donation=success",
        cancel_url:
          "http://localhost:3000/home?account=donate&donation=canceled",
      });
      // No Stripe customer, product or price is used or made
      expect(params).not.toHaveProperty("customer");
      expect(params.line_items[0]).not.toHaveProperty("price");
    },
  );

  test.each([
    [undefined, "/home"],
    ["/home", "/home"],
    ["/group/ABCD-EF23", "/group/ABCD-EF23"],
    ["/group/k3x-042", "/group/k3x-042"],
    [
      "/group/0b5c3f9e-6a1d-4c8e-9f2a-7d3e1b4c5a6f",
      "/group/0b5c3f9e-6a1d-4c8e-9f2a-7d3e1b4c5a6f",
    ],
  ])(
    "returnTo %j sends the donor back to %s with the donate tab open",
    async (returnTo, path) => {
      const create = vi
        .spyOn(stripe.checkout.sessions, "create")
        .mockResolvedValue({ id: "cs_1", url: "https://checkout.example" });
      const a = await createUser();

      expect((await checkout(a, { amount: 500, returnTo })).status).toBe(200);
      expect(create.mock.calls[0][0]).toMatchObject({
        success_url: `http://localhost:3000${path}?account=donate&donation=success`,
        cancel_url: `http://localhost:3000${path}?account=donate&donation=canceled`,
      });
    },
  );

  test("a demo visitor can donate with a test key", async () => {
    const create = vi
      .spyOn(stripe.checkout.sessions, "create")
      .mockResolvedValue({ id: "cs_1", url: "https://checkout.example/cs_1" });
    const { body } = await request(srv.server).post("/api/auth/demo");
    const res = await checkout({ token: body.accessToken }, { amount: 500 });
    expect(res.status).toBe(200);
    expect(create.mock.calls[0][0]).toMatchObject({
      client_reference_id: body.id,
    });
  });

  test("Stripe being unreachable is a 500", async () => {
    const a = await createUser();
    const res = await checkout(a, { amount: 500 });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
  });

  describe("rate limit", () => {
    const stub = () =>
      vi
        .spyOn(stripe.checkout.sessions, "create")
        .mockResolvedValue({ id: "cs_1", url: "https://checkout.example" });
    const from = (u, ip) =>
      checkout(u, { amount: 500 }).set("X-Forwarded-For", ip);

    test("every checkout counts: the 4th in 15 minutes never reaches Stripe", async () => {
      const create = stub();
      const a = await createUser();
      for (let i = 0; i < 3; i++) {
        expect((await from(a, "203.0.113.30")).status).toBe(200);
      }
      const blocked = await from(a, "203.0.113.30");
      expect(blocked.status).toBe(429);
      expect(blocked.body).toEqual({ error: expect.any(String) });
      const retryAfter = Number(blocked.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(15 * 60);
      expect(create).toHaveBeenCalledTimes(3);
    });

    test("one IP gets 10 checkouts per 10 minutes across accounts", async () => {
      stub();
      const many = await users(11);
      for (const u of many.slice(0, 10)) {
        expect((await from(u, "203.0.113.31")).status).toBe(200);
      }
      expect((await from(many[10], "203.0.113.31")).status).toBe(429);
      expect((await from(many[10], "203.0.113.32")).status).toBe(200);
    });

    test("a burst of parallel checkouts opens only 3 sessions", async () => {
      const create = stub();
      const a = await createUser();
      const results = await Promise.all(
        Array.from({ length: 10 }, () => from(a, "203.0.113.33")),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 200, 200, ...Array(7).fill(429)]);
      expect(create).toHaveBeenCalledTimes(3);
    });

    test("a failed checkout counts once", async () => {
      const a = await createUser();
      for (let i = 0; i < 3; i++) {
        expect((await from(a, "203.0.113.34")).status).toBe(500);
      }
      expect((await from(a, "203.0.113.34")).status).toBe(429);
    });
  });
});

describe("webhook", () => {
  const send = (payload, signature) => {
    const req = request(srv.server)
      .post("/api/webhooks")
      .set("Content-Type", "application/json");
    if (signature) req.set("Stripe-Signature", signature);
    return req.send(payload);
  };
  const sign = (payload, secret = WEBHOOK_SECRET, timestamp) =>
    stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp });

  let eventCount = 0;
  const event = (type, object) =>
    JSON.stringify({
      id: `evt_${(eventCount += 1)}`,
      object: "event",
      type,
      created: 1764460800 + eventCount,
      data: { object },
    });
  const deliver = (payload) => send(payload, sign(payload));

  // A Checkout Session as Stripe sends it for a donation
  const session = (userId, overrides = {}) => ({
    id: `cs_${userId}`,
    object: "checkout.session",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    amount_total: 500,
    currency: "cad",
    client_reference_id: userId,
    metadata: { userId },
    customer: null,
    ...overrides,
  });
  const completed = (userId, overrides) =>
    event("checkout.session.completed", session(userId, overrides));

  test.each([
    ["no signature", () => undefined],
    ["a signature made with another secret", (p) => sign(p, "whsec_other")],
    ["a signature of another body", () => sign("{}")],
    // Stripe's replay window is five minutes
    [
      "a signature older than five minutes",
      (p) => sign(p, WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 301),
    ],
  ])("an event with %s is a 400 and records nothing", async (_, makeSig) => {
    const a = await createUser();
    const payload = completed(a.user.id);
    const res = await send(payload, makeSig(payload));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid signature" });
    expect(await prisma.donation.count()).toBe(0);
    expect(await isSupporter(a)).toBe(false);
  });

  test("a paid checkout records the donation and makes the donor a supporter", async () => {
    const a = await createUser();
    const res = await deliver(completed(a.user.id, { amount_total: 1000 }));
    expect(res.status).toBe(200);
    expect(await prisma.donation.findMany()).toEqual([
      {
        id: expect.any(String),
        stripeSessionId: `cs_${a.user.id}`,
        amount: 1000,
        currency: "cad",
        userId: a.user.id,
        createdAt: expect.any(Date),
      },
    ]);
    const me = await as(a.token).get("/api/auth/me");
    expect(me.body.isSupporter).toBe(true);
  });

  test("a replayed event and a second event for the same checkout record one donation", async () => {
    const a = await createUser();
    const payload = completed(a.user.id);
    const { id } = JSON.parse(payload);

    const first = await deliver(payload);
    expect(first.body).toEqual({ stripeEvent: id, received: true });
    const again = await deliver(payload);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
    // A different event about the same, already recorded session
    const other = event(
      "checkout.session.async_payment_succeeded",
      session(a.user.id),
    );
    expect((await deliver(other)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(1);

    // Remembered for longer than Stripe retries, but not forever
    const ttl = await redisClient.ttl(`stripe:event:${id}`);
    expect(ttl).toBeGreaterThan(3 * 24 * 60 * 60);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60);
  });

  test("an unpaid checkout counts only once its payment succeeds", async () => {
    const a = await createUser();
    const unpaid = completed(a.user.id, { payment_status: "unpaid" });
    expect((await deliver(unpaid)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(0);
    expect(await isSupporter(a)).toBe(false);

    const failed = event(
      "checkout.session.async_payment_failed",
      session(a.user.id, { payment_status: "unpaid" }),
    );
    expect((await deliver(failed)).status).toBe(200);
    expect(await isSupporter(a)).toBe(false);

    const succeeded = event(
      "checkout.session.async_payment_succeeded",
      session(a.user.id),
    );
    expect((await deliver(succeeded)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(1);
    expect(await isSupporter(a)).toBe(true);
  });

  test("an expired checkout is acknowledged and records nothing", async () => {
    const a = await createUser();
    const payload = event(
      "checkout.session.expired",
      session(a.user.id, { status: "expired", payment_status: "unpaid" }),
    );
    expect((await deliver(payload)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(0);
  });

  test("group members see the crown, but not the donation", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    const watcher = await connectSocket(srv, b.token);
    sockets.push(watcher);
    const updated = new Promise((resolve) =>
      watcher.once(E.MEMBER_UPDATED, resolve),
    );

    expect((await deliver(completed(a.user.id))).status).toBe(200);
    const { user } = await updated;
    expect(user).toEqual({ id: a.user.id, isSupporter: true });

    const group = await as(b.token).get(`/api/groups/${groupId}`);
    const supporter = (id) =>
      group.body.members.find((m) => m.id === id).isSupporter;
    expect(supporter(a.user.id)).toBe(true);
    expect(supporter(b.user.id)).toBe(false);
    expect(group.body.owner.isSupporter).toBe(true);
    expect(JSON.stringify(group.body)).not.toMatch(/donation|amount|cs_/i);
    expect(JSON.stringify(user)).not.toMatch(/donation|amount|cs_/i);
  });

  test("every paid donation is kept, and they outlive the account", async () => {
    const a = await createUser();
    expect((await deliver(completed(a.user.id))).status).toBe(200);
    const second = completed(a.user.id, { id: "cs_second", amount_total: 300 });
    expect((await deliver(second)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(2);
    expect(await isSupporter(a)).toBe(true);

    expect((await as(a.token).delete(`/api/users/${a.user.id}`)).status).toBe(
      204,
    );
    const donations = await prisma.donation.findMany();
    expect(donations.map((d) => d.userId)).toEqual([null, null]);
  });

  test("a paid checkout this app did not open records nothing", async () => {
    const a = await createUser();
    const payload = completed(a.user.id, {
      id: "cs_other_app",
      metadata: {},
    });
    expect((await deliver(payload)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(0);
    expect(await isSupporter(a)).toBe(false);
  });

  test("a donation by a user who no longer exists is still recorded", async () => {
    const payload = completed("00000000-0000-0000-0000-000000000000");
    expect((await deliver(payload)).status).toBe(200);
    const [donation] = await prisma.donation.findMany();
    expect(donation).toMatchObject({ amount: 500, userId: null });
  });

  test("a donation that arrives after the donor's demo was swept is recorded without them", async () => {
    const { body } = await request(srv.server).post("/api/auth/demo");
    await prisma.user.updateMany({
      data: { demoExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await sweepDemos()).toBe(4);
    expect((await deliver(completed(body.id))).status).toBe(200);
    const [donation] = await prisma.donation.findMany();
    expect(donation).toMatchObject({ amount: 500, userId: null });
  });

  test("a failure worth retrying is a 500, and the retry is applied", async () => {
    const a = await createUser();
    const payload = completed(a.user.id);
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      new Error("database unreachable"),
    );
    const logged = vi.spyOn(logger, "error");
    const failed = await deliver(payload);
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: "Failed to process a webhook event" });
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: JSON.parse(payload).id }),
      "Stripe webhook event failed",
    );
    expect(await prisma.donation.count()).toBe(0);

    expect((await deliver(payload)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(1);
  });

  test("a redelivery whose marker vanished mid-check is sent back, and the retry is applied", async () => {
    const a = await createUser();
    const payload = completed(a.user.id);
    const { id } = JSON.parse(payload);
    await redisClient.set(`stripe:event:${id}`, "pending");
    // A failing first delivery clears the marker between SET NX and GET
    vi.spyOn(redisClient, "get").mockResolvedValueOnce(null);
    expect((await deliver(payload)).status).toBe(409);
    expect(await prisma.donation.count()).toBe(0);

    await redisClient.del(`stripe:event:${id}`);
    expect((await deliver(payload)).status).toBe(200);
    expect(await prisma.donation.count()).toBe(1);
    expect(await isSupporter(a)).toBe(true);
  });

  test("an unexpected marker value is not treated as done", async () => {
    const a = await createUser();
    const payload = completed(a.user.id);
    const { id } = JSON.parse(payload);
    await redisClient.set(`stripe:event:${id}`, "garbage");
    expect((await deliver(payload)).status).toBe(409);
    expect(await prisma.donation.count()).toBe(0);
  });

  test("a redelivery while the first is still running is sent back for later", async () => {
    const a = await createUser();
    const transaction = prisma.$transaction.bind(prisma);
    let release;
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(
      (...args) =>
        new Promise((resolve) => {
          release = () => resolve(transaction(...args));
        }),
    );
    const payload = completed(a.user.id);
    // then() sends the request now
    const first = deliver(payload).then((res) => res);
    await vi.waitFor(() => expect(release).toBeDefined());

    const second = await deliver(payload);
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect(await prisma.donation.count()).toBe(1);
  });
});
