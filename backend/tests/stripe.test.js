import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import { stripe } from "../lib/stripe.js";
import { FREE_GROUP_SIZE, MAX_GROUP_SIZE } from "../lib/entitlements.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import {
  connectSocket,
  createUser,
  encodePolyline6,
  startServer,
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
beforeEach(() =>
  prisma.plan.create({ data: { name: "standard", planId: "price_standard" } }),
);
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

const subscribe = async (user, status = "active", id = `sub_${user.id}`) =>
  prisma.subscription.create({
    data: {
      userId: user.id,
      customerId: `cus_${user.id}`,
      subscriptionId: id,
      status,
    },
  });

const stored = (user) =>
  prisma.subscription.findUnique({ where: { userId: user.id } });

const statusOf = async (u) =>
  (await as(u.token).get(`/api/users/${u.user.id}/subscription-status`)).body;

const join = (u, groupId) => as(u.token).post(`/api/groups/${groupId}/join`);

// A group owned by owner with the given members in it
const makeGroup = async (owner, ...members) => {
  const { body } = await as(owner.token).post("/api/groups");
  for (const m of members) expect((await join(m, body.id)).status).toBe(200);
  return body.id;
};

test.each([
  ["post", "/api/subscriptions/checkout-subscription"],
  ["post", "/api/subscriptions/create-portal-session"],
  ["get", "/api/subscriptions/u1"],
])("%s %s without a token is 401", async (method, path) => {
  const res = await request(srv.server)[method](path);
  expect(res.status).toBe(401);
  expect(res.body).toEqual({ error: "Authentication required" });
});

describe("free core loop", () => {
  test("an unsubscribed user can share where they are, plan and drive a trip", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    const watcher = await connectSocket(srv, b.token);
    sockets.push(watcher);

    const position = await as(a.token)
      .patch(`/api/users/${a.user.id}/position?field=location`)
      .send({ latitude: 43.66, longitude: -79.39 });
    expect(position.status).toBe(200);
    const destination = await as(b.token)
      .patch(`/api/users/${b.user.id}/destination`)
      .send({
        name: "CN Tower",
        address: "290 Bremner Blvd, Toronto",
        location: { latitude: 43.6426, longitude: -79.3871 },
      });
    expect(destination.status).toBe(200);
    expect(
      (await as(a.token).post(`/api/groups/${groupId}/become-driver`)).status,
    ).toBe(200);
    const route = await as(a.token)
      .put(`/api/groups/${groupId}/route`)
      .send({
        geometry: encodePolyline6([
          [-79.39, 43.66],
          [-79.3871, 43.6426],
        ]),
        distance: 1200,
        duration: 300,
        checkpoints: [
          {
            id: "p1",
            name: "CN Tower",
            color: "#ff0000",
            location: { latitude: 43.6426, longitude: -79.3871 },
          },
        ],
      });
    expect(route.status).toBe(200);

    const driver = await connectSocket(srv, a.token);
    sockets.push(driver);
    const heading = new Promise((resolve) =>
      watcher.once(E.DRIVER_HEADING_UPDATED, resolve),
    );
    driver.emit(E.UPDATE_HEADING, { heading: 90 });
    expect(await heading).toEqual({ userId: a.user.id, heading: 90 });

    expect(await statusOf(a)).toEqual({
      subscriptionStatus: "inactive",
      subscribed: false,
    });
  });
});

describe("group size", () => {
  // The owner's subscription status, and how many members their group takes
  test.each([
    [null, FREE_GROUP_SIZE, true],
    ["past_due", FREE_GROUP_SIZE, true],
    ["canceled", FREE_GROUP_SIZE, true],
    ["active", MAX_GROUP_SIZE, false],
    ["trialing", MAX_GROUP_SIZE, false],
  ])(
    "an owner whose subscription is %s gets %i seats",
    async (status, capacity, canUpgrade) => {
      const [owner, ...rest] = await users(capacity + 1);
      if (status) await subscribe(owner.user, status);
      const groupId = await makeGroup(owner, ...rest.slice(0, -1));

      const group = await as(owner.token).get(`/api/groups/${groupId}`);
      expect(group.body).toMatchObject({ capacity, canUpgrade });
      expect(group.body.members).toHaveLength(capacity);

      const extra = rest.at(-1);
      const res = await join(extra, groupId);
      if (canUpgrade) {
        expect(res.status).toBe(402);
        expect(res.body.error).toBe(
          `This group is full. Free groups hold up to ${FREE_GROUP_SIZE} members; the owner can subscribe to allow up to ${MAX_GROUP_SIZE}.`,
        );
      } else {
        expect(res.status).toBe(409);
        expect(res.body).toEqual({ error: "This group is full" });
      }
      expect(await prisma.user.count({ where: { groupId } })).toBe(capacity);
    },
  );

  test("only the owner's subscription counts, not the joiner's", async () => {
    const [owner, ...rest] = await users(FREE_GROUP_SIZE + 1);
    const groupId = await makeGroup(owner, ...rest.slice(0, -1));
    const joiner = rest.at(-1);
    await subscribe(joiner.user);
    expect((await join(joiner, groupId)).status).toBe(402);

    await subscribe(owner.user);
    expect((await join(joiner, groupId)).status).toBe(200);
    const mine = await as(joiner.token).get("/api/users/me/group");
    expect(mine.body).toMatchObject({
      capacity: MAX_GROUP_SIZE,
      canUpgrade: false,
    });
  });

  test("a new owner's subscription decides the size after a transfer", async () => {
    const [owner, member] = await users(2);
    await subscribe(owner.user);
    const groupId = await makeGroup(owner, member);
    const socket = await connectSocket(srv, member.token);
    sockets.push(socket);
    const changed = new Promise((resolve) =>
      socket.once(E.OWNER_CHANGED, resolve),
    );

    const leave = await as(owner.token)
      .post(`/api/groups/${groupId}/leave`)
      .send({ action: "transfer", newOwnerId: member.user.id });
    expect(leave.status).toBe(200);
    expect(await changed).toMatchObject({
      owner: { id: member.user.id },
      capacity: FREE_GROUP_SIZE,
      canUpgrade: true,
    });
  });
});

describe("checkout", () => {
  const checkout = (u, plan) =>
    as(u.token).post("/api/subscriptions/checkout-subscription").send({ plan });

  test("an unknown plan is a 400 and never reaches Stripe", async () => {
    const create = vi.spyOn(stripe.checkout.sessions, "create");
    const a = await createUser();
    for (const plan of ["free", "../../../admin", ""]) {
      expect((await checkout(a, plan)).status, plan).toBe(400);
    }
    expect(create).not.toHaveBeenCalled();
  });

  test("a known plan opens a Stripe checkout for the caller", async () => {
    const create = vi
      .spyOn(stripe.checkout.sessions, "create")
      .mockResolvedValue({ id: "cs_1", url: "https://checkout.example/cs_1" });
    const a = await createUser();

    const res = await checkout(a, "Standard");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: "cs_1",
      userId: a.user.id,
      url: "https://checkout.example/cs_1",
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_email: a.user.email,
        line_items: [{ price: "price_standard", quantity: 1 }],
        metadata: { action: "subscription", userId: a.user.id },
        // Back on a page that waits for the webhook
        success_url: "http://localhost:3000/account/subscribe?checkout=success",
      }),
      expect.anything(),
    );

    // Paying twice is refused before Stripe is asked again
    await subscribe(a.user);
    expect((await checkout(a, "standard")).status).toBe(409);
    expect(create).toHaveBeenCalledTimes(1);
  });

  test.each(["past_due", "unpaid", "paused"])(
    "a subscription that is %s is fixed in the portal, not paid for twice",
    async (status) => {
      const create = vi.spyOn(stripe.checkout.sessions, "create");
      const a = await createUser();
      await subscribe(a.user, status);
      const res = await checkout(a, "standard");
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "User already has a subscription" });
      expect(create).not.toHaveBeenCalled();
    },
  );

  test("a returning subscriber keeps their Stripe customer", async () => {
    const create = vi
      .spyOn(stripe.checkout.sessions, "create")
      .mockResolvedValue({ id: "cs_2", url: "https://checkout.example/cs_2" });
    const a = await createUser();
    await subscribe(a.user, "canceled");
    expect((await checkout(a, "standard")).status).toBe(200);
    const [params] = create.mock.calls[0];
    expect(params.customer).toBe(`cus_${a.user.id}`);
    expect(params).not.toHaveProperty("customer_email");
  });
});

// A subscription as Stripe returns it (API version 2025-07-30.basil)
const stripeSubscription = (user, overrides = {}) => ({
  id: `sub_${user.id}`,
  object: "subscription",
  customer: `cus_${user.id}`,
  status: "active",
  start_date: 1764460800,
  metadata: { userId: user.id },
  items: {
    data: [
      {
        price: {
          id: "price_standard",
          unit_amount: 500,
          recurring: { interval: "month" },
        },
        current_period_start: 1764460800,
        current_period_end: 1767139200,
      },
    ],
  },
  ...overrides,
});

describe("subscription detail", () => {
  test("shows the plan, price and next billing date from Stripe", async () => {
    const a = await createUser();
    const plan = await prisma.plan.findUnique({ where: { name: "standard" } });
    await prisma.subscription.create({
      data: {
        userId: a.user.id,
        customerId: `cus_${a.user.id}`,
        subscriptionId: `sub_${a.user.id}`,
        planId: plan.id,
        status: "active",
      },
    });
    vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
      stripeSubscription(a.user),
    );
    const res = await as(a.token).get(`/api/subscriptions/${a.user.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: "standard",
      amount: "5.00",
      interval: "Monthly",
      nextBillingDate: "2025-12-31T00:00:00.000Z",
      startDate: "2025-11-30T00:00:00.000Z",
      status: "active",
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
  const sign = (payload, secret = WEBHOOK_SECRET) =>
    stripe.webhooks.generateTestHeaderString({ payload, secret });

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

  // Stripe's current state of the subscription(s), whatever an event says
  const stripeHas = (...subscriptions) =>
    vi
      .spyOn(stripe.subscriptions, "retrieve")
      .mockImplementation(async (id) => {
        const found = subscriptions.find((s) => s.id === id);
        if (found) return found;
        throw new stripe.errors.StripeInvalidRequestError({
          message: `No such subscription: '${id}'`,
          code: "resource_missing",
        });
      });

  const checkoutCompleted = (user, subscription = `sub_${user.id}`) =>
    event("checkout.session.completed", {
      id: "cs_1",
      object: "checkout.session",
      mode: "subscription",
      subscription,
      metadata: { action: "subscription", userId: user.id },
    });
  const invoiceEvent = (type, user, subscription = `sub_${user.id}`) =>
    event(type, {
      id: "in_1",
      object: "invoice",
      customer: `cus_${user.id}`,
      parent: {
        type: "subscription_details",
        subscription_details: { subscription, metadata: { userId: user.id } },
      },
    });

  test.each([
    ["no signature", () => undefined],
    ["a signature made with another secret", (p) => sign(p, "whsec_other")],
    ["a signature of another body", () => sign("{}")],
  ])("an event with %s is a 400 and changes nothing", async (_, makeSig) => {
    const a = await createUser();
    await subscribe(a.user);
    const payload = event(
      "customer.subscription.deleted",
      stripeSubscription(a.user, { status: "canceled" }),
    );
    const res = await send(payload, makeSig(payload));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid signature" });
    expect((await stored(a.user)).status).toBe("active");
  });

  test("a completed checkout subscribes the user and unlocks larger groups", async () => {
    const [a, ...rest] = await users(FREE_GROUP_SIZE + 1);
    const groupId = await makeGroup(a, ...rest.slice(0, -1));
    expect((await join(rest.at(-1), groupId)).status).toBe(402);
    const retrieve = stripeHas(stripeSubscription(a.user));

    const res = await deliver(checkoutCompleted(a.user));
    expect(res.status).toBe(200);
    expect(retrieve).toHaveBeenCalledWith(`sub_${a.user.id}`);
    expect(await stored(a.user)).toMatchObject({
      customerId: `cus_${a.user.id}`,
      subscriptionId: `sub_${a.user.id}`,
      status: "active",
      startDate: new Date(1764460800 * 1000),
      endDate: new Date(1767139200 * 1000),
    });
    expect(await statusOf(a)).toEqual({
      subscriptionStatus: "active",
      subscribed: true,
    });
    expect((await join(rest.at(-1), groupId)).status).toBe(200);
  });

  test("a checkout for one-off payments is ignored", async () => {
    const a = await createUser();
    const retrieve = stripeHas();
    const payload = event("checkout.session.completed", {
      id: "cs_1",
      mode: "payment",
      metadata: { userId: a.user.id },
    });
    expect((await deliver(payload)).status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(await prisma.subscription.count()).toBe(0);
  });

  test("an expired checkout is acknowledged and changes nothing", async () => {
    const a = await createUser();
    const retrieve = stripeHas();
    const payload = event("checkout.session.expired", {
      id: "cs_1",
      object: "checkout.session",
      mode: "subscription",
      status: "expired",
      subscription: null,
      metadata: { action: "subscription", userId: a.user.id },
    });
    const res = await deliver(payload);
    expect(res.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(await prisma.subscription.count()).toBe(0);
  });

  test.each([
    ["customer.subscription.updated", "past_due"],
    ["customer.subscription.deleted", "canceled"],
  ])("%s stores Stripe's status %s", async (type, status) => {
    const a = await createUser();
    await subscribe(a.user);
    const current = stripeSubscription(a.user, { status });
    stripeHas(current);
    expect((await deliver(event(type, current))).status).toBe(200);
    expect((await stored(a.user)).status).toBe(status);
    expect((await statusOf(a)).subscribed).toBe(false);
  });

  test.each([
    ["invoice.payment_succeeded", "active"],
    ["invoice.payment_failed", "past_due"],
  ])("%s stores Stripe's status %s", async (type, status) => {
    const a = await createUser();
    await subscribe(a.user, status === "active" ? "past_due" : "active");
    stripeHas(stripeSubscription(a.user, { status }));
    expect((await deliver(invoiceEvent(type, a.user))).status).toBe(200);
    expect((await stored(a.user)).status).toBe(status);
  });

  test("an event that arrives late cannot roll back newer state", async () => {
    const a = await createUser();
    await subscribe(a.user);
    // The cancellation was sent after the update, but arrives first
    const canceled = stripeSubscription(a.user, { status: "canceled" });
    stripeHas(canceled);
    const older = event(
      "customer.subscription.updated",
      stripeSubscription(a.user, { status: "active" }),
    );
    const newer = event("customer.subscription.deleted", canceled);
    expect((await deliver(newer)).status).toBe(200);
    expect((await deliver(older)).status).toBe(200);
    expect((await stored(a.user)).status).toBe("canceled");
  });

  test("a late event about a previous subscription keeps the current one", async () => {
    const a = await createUser();
    await subscribe(a.user, "active", "sub_new");
    const old = stripeSubscription(a.user, {
      id: "sub_old",
      status: "canceled",
    });
    stripeHas(old, stripeSubscription(a.user, { id: "sub_new" }));
    expect(
      (await deliver(event("customer.subscription.deleted", old))).status,
    ).toBe(200);
    expect(await stored(a.user)).toMatchObject({
      subscriptionId: "sub_new",
      status: "active",
    });
  });

  test("a customer deleted in Stripe loses their subscription", async () => {
    const a = await createUser();
    await subscribe(a.user);
    const payload = event("customer.deleted", {
      id: `cus_${a.user.id}`,
      object: "customer",
    });
    expect((await deliver(payload)).status).toBe(200);
    expect(await stored(a.user)).toBeNull();
  });

  test("a late cancellation does not bring back a deleted customer", async () => {
    const a = await createUser();
    await subscribe(a.user);
    const canceled = stripeSubscription(a.user, { status: "canceled" });
    stripeHas(canceled);
    const deleted = event("customer.deleted", {
      id: `cus_${a.user.id}`,
      object: "customer",
    });
    expect((await deliver(deleted)).status).toBe(200);
    expect(
      (await deliver(event("customer.subscription.deleted", canceled))).status,
    ).toBe(200);
    expect(await stored(a.user)).toBeNull();
  });

  test("events for one user are synced one at a time, so the newest state wins", async () => {
    const a = await createUser();
    await subscribe(a.user);
    // Stripe answers the first read with the state before the cancellation,
    // slowly, and the second with the canceled state
    let release;
    const retrieve = vi
      .spyOn(stripe.subscriptions, "retrieve")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve(stripeSubscription(a.user));
          }),
      )
      .mockResolvedValueOnce(
        stripeSubscription(a.user, { status: "canceled" }),
      );
    const current = stripeSubscription(a.user);
    // then() sends the request now
    const first = deliver(event("customer.subscription.updated", current)).then(
      (res) => res,
    );
    await vi.waitFor(() => expect(release).toBeDefined());
    const second = deliver(
      event("customer.subscription.deleted", current),
    ).then((res) => res);
    // The second sync waits for the first instead of reading Stripe now
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(retrieve).toHaveBeenCalledTimes(1);

    release();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(retrieve).toHaveBeenCalledTimes(2);
    expect((await stored(a.user)).status).toBe("canceled");
  });

  // None of these can ever succeed, so Stripe must not retry them
  test.each([
    [
      "an unknown user",
      () => checkoutCompleted({ id: "00000000-0000-0000-0000-000000000000" }),
      (a) => stripeHas(stripeSubscription(a.user)),
    ],
    [
      "a subscription Stripe does not know",
      (a) => checkoutCompleted(a.user, "sub_missing"),
      () => stripeHas(),
    ],
    [
      "a subscription of another user",
      (a) => checkoutCompleted(a.user),
      (a) =>
        stripeHas(stripeSubscription(a.user, { metadata: { userId: "x" } })),
    ],
    [
      "an unknown price",
      (a) => checkoutCompleted(a.user),
      (a) =>
        stripeHas(
          stripeSubscription(a.user, {
            items: { data: [{ price: { id: "price_other" } }] },
          }),
        ),
    ],
    [
      "no user id",
      (a) =>
        event("customer.subscription.updated", {
          ...stripeSubscription(a.user),
          metadata: {},
        }),
      () => stripeHas(),
    ],
  ])(
    "an event about %s is acknowledged and changes nothing",
    async (_, payloadFor, mockFor) => {
      const a = await createUser();
      mockFor(a);
      const res = await deliver(payloadFor(a));
      expect(res.status).toBe(200);
      expect(await prisma.subscription.count()).toBe(0);
    },
  );

  test("a failure worth retrying is a 500, and the retry is applied", async () => {
    const a = await createUser();
    const payload = checkoutCompleted(a.user);
    // Nothing stubbed: the SDK cannot reach Stripe
    const failed = await deliver(payload);
    expect(failed.status).toBe(500);
    expect(failed.body).toMatchObject({ received: false });
    expect(await prisma.subscription.count()).toBe(0);

    stripeHas(stripeSubscription(a.user));
    expect((await deliver(payload)).status).toBe(200);
    expect((await stored(a.user)).status).toBe("active");
  });

  test("a redelivered event is acknowledged without being applied again", async () => {
    const a = await createUser();
    const retrieve = stripeHas(stripeSubscription(a.user));
    const payload = checkoutCompleted(a.user);
    const { id } = JSON.parse(payload);

    const first = await deliver(payload);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ stripeEvent: id, received: true });
    const again = await deliver(payload);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
    expect(retrieve).toHaveBeenCalledTimes(1);

    // Remembered for longer than Stripe retries, but not forever
    const ttl = await redisClient.ttl(`stripe:event:${id}`);
    expect(ttl).toBeGreaterThan(3 * 24 * 60 * 60);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60);
  });

  test("a redelivery while the first is still running is sent back for later", async () => {
    const a = await createUser();
    let release;
    vi.spyOn(stripe.subscriptions, "retrieve").mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(stripeSubscription(a.user));
        }),
    );
    const payload = checkoutCompleted(a.user);
    const first = deliver(payload).then((res) => res);
    await vi.waitFor(() => expect(release).toBeDefined());

    const second = await deliver(payload);
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect((await stored(a.user)).status).toBe("active");
  });
});
