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
import { stripe } from "../lib/stripe.js";
import { createUser, startServer } from "./helpers.js";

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
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => vi.restoreAllMocks());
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

const subscribe = (user, status = "active") =>
  prisma.subscription.create({
    data: {
      userId: user.id,
      customerId: `cus_${user.id}`,
      subscriptionId: `sub_${user.id}`,
      status,
    },
  });

const move = (u) =>
  as(u.token)
    .patch(`/api/users/${u.user.id}/position?field=location`)
    .send({ latitude: 43.66, longitude: -79.39 });

const statusOf = async (u) =>
  (await as(u.token).get(`/api/users/${u.user.id}/subscription-status`)).body
    .subscriptionStatus;

test.each([
  ["post", "/api/subscriptions/checkout-subscription"],
  ["post", "/api/subscriptions/create-portal-session"],
  ["get", "/api/subscriptions/u1"],
])("%s %s without a token is 401", async (method, path) => {
  const res = await request(srv.server)[method](path);
  expect(res.status).toBe(401);
  expect(res.body).toEqual({ error: "Authentication required" });
});

describe("subscription check", () => {
  test("sharing a position needs an active subscription", async () => {
    const a = await createUser();
    const res = await move(a);
    expect(res.status).toBe(402);
    expect(res.body).toMatchObject({ subscriptionStatus: "inactive" });
    expect(await statusOf(a)).toBe("inactive");

    await subscribe(a.user, "past_due");
    expect((await move(a)).status).toBe(402);

    await prisma.subscription.update({
      where: { userId: a.user.id },
      data: { status: "active" },
    });
    expect((await move(a)).status).toBe(200);
    expect(await statusOf(a)).toBe("active");
  });

  test("a user cannot mark their own subscription active", async () => {
    const a = await createUser();
    const profile = await as(a.token)
      .patch(`/api/users/${a.user.id}`)
      .field("subscription", "active");
    expect(profile.status).toBe(400);
    const post = await as(a.token)
      .post(`/api/users/${a.user.id}/subscription-status`)
      .send({ status: "active" });
    expect(post.status).toBe(404);
    expect(await statusOf(a)).toBe("inactive");
    expect(await prisma.subscription.count()).toBe(0);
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
    await prisma.plan.create({
      data: { name: "standard", planId: "price_standard" },
    });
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
      }),
      expect.anything(),
    );

    // Paying twice is refused before Stripe is asked again
    await subscribe(a.user);
    expect((await checkout(a, "standard")).status).toBe(409);
    expect(create).toHaveBeenCalledTimes(1);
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

  const deletedEvent = (user) =>
    JSON.stringify({
      id: "evt_1",
      type: "customer.subscription.deleted",
      data: {
        object: { id: `sub_${user.id}`, metadata: { userId: user.id } },
      },
    });

  test.each([
    ["no signature", () => undefined],
    ["a signature made with another secret", (p) => sign(p, "whsec_other")],
    ["a signature of another body", () => sign("{}")],
  ])("an event with %s is a 400 and changes nothing", async (_, makeSig) => {
    const a = await createUser();
    await subscribe(a.user);
    const payload = deletedEvent(a.user);
    const res = await send(payload, makeSig(payload));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid signature" });
    expect(await prisma.subscription.count()).toBe(1);
  });

  test("a signed event is applied once, and a redelivery is acknowledged", async () => {
    const a = await createUser();
    await subscribe(a.user);
    expect((await move(a)).status).toBe(200);
    const payload = deletedEvent(a.user);

    const first = await send(payload, sign(payload));
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ stripeEvent: "evt_1", received: true });
    expect(await prisma.subscription.count()).toBe(0);
    expect((await move(a)).status).toBe(402);

    const again = await send(payload, sign(payload));
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
  });
});
