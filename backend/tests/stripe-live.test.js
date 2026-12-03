import request from "supertest";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { stripe } from "../lib/stripe.js";
import { createUser, startServer } from "./helpers.js";

// Stripe on with a live key. lib/stripe.js reads the key when it is first
// imported, so live mode needs a file of its own (see stripe.test.js).
vi.hoisted(() =>
  Object.assign(process.env, {
    STRIPE_ENABLED: "true",
    STRIPE_SKEY: "sk_live_dummy",
    STRIPE_WEBHOOK_SIGNING_SECRET: "whsec_test",
  }),
);

// Pointed at a closed local port, so nothing ever reaches Stripe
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

const checkout = (token, body) =>
  request(srv.server)
    .post("/api/donations/checkout")
    .set("Authorization", `Bearer ${token}`)
    .send(body);

test("the donation options report live mode", async () => {
  const res = await request(srv.server).get("/api/donations/options");
  expect(res.body.testMode).toBe(false);
});

test("a demo visitor cannot make a real donation", async () => {
  const create = vi.spyOn(stripe.checkout.sessions, "create");
  const { body } = await request(srv.server).post("/api/auth/demo");
  const res = await checkout(body.accessToken, { amount: 500 });
  expect(res.status).toBe(403);
  expect(res.body).toEqual({
    error: "A demo account cannot make a real donation",
  });
  // An invalid body is still rejected first
  expect((await checkout(body.accessToken, { amount: 1 })).status).toBe(400);
  expect(create).not.toHaveBeenCalled();
});

test("an account still donates with a live key", async () => {
  vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({
    id: "cs_1",
    url: "https://checkout.example/cs_1",
  });
  const a = await createUser();
  const res = await checkout(a.token, { amount: 500 });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ url: "https://checkout.example/cs_1" });
});
