import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { emailSchema } from "../utils/validateInput.js";
import { TEST_PASSWORD, startServer } from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

const signup = (email, name = "Ann Lee") =>
  request(srv.server)
    .post("/api/auth/signup")
    .send({ name, email, password: TEST_PASSWORD });
const signin = (email) =>
  request(srv.server)
    .post("/api/auth/signin")
    .send({ email, password: TEST_PASSWORD });

test("emails are stored lowercase and sign in in any case", async () => {
  expect((await signup("  Ann.Lee@Example.COM ")).status).toBe(201);
  const user = await prisma.user.findFirstOrThrow();
  expect(user.email).toBe("ann.lee@example.com");
  // Nothing proved the address is theirs
  expect(user.emailVerified).toBe(false);

  for (const email of ["ann.lee@example.com", "ANN.LEE@EXAMPLE.COM"]) {
    const res = await signin(email);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(user.id);
  }
});

test("the same email in another case is the same account", async () => {
  expect((await signup("ann@example.com")).status).toBe(201);
  const res = await signup("Ann@Example.com");
  expect(res.status).toBe(409);
  expect(res.body.error).toBe("An account with this email already exists");
  expect(await prisma.user.count()).toBe(1);
});

test("parallel sign-ups in different cases create one account", async () => {
  const results = await Promise.all(
    [
      "bob@example.com",
      "Bob@example.com",
      "BOB@example.com",
      "bob@Example.com",
    ].map((email) => signup(email)),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  expect(await prisma.user.count()).toBe(1);
});

test("the database refuses a second email that differs only in case", async () => {
  const data = { name: "A", color: "#000" };
  await prisma.user.create({ data: { ...data, email: "carol@example.com" } });
  await expect(
    prisma.user.create({ data: { ...data, email: "Carol@example.com" } }),
  ).rejects.toMatchObject({ code: "P2002" });
});

test("names in any script are accepted and whitespace is collapsed", async () => {
  const name = "  Jos\u00e9   \u00d1u\u00f1ez 3 ";
  const res = await signup("jose@example.com", name);
  expect(res.status).toBe(201);
  expect(res.body.user.name).toBe("Jos\u00e9 \u00d1u\u00f1ez 3");
});

test.each([
  ["O'Brien@Acme.com", "o'brien@acme.com"],
  ["ivan@site.xn--p1ai", "ivan@site.xn--p1ai"],
  ["a@xn--80ak6aa92e.com", "a@xn--80ak6aa92e.com"],
  ["ann@", undefined],
  ["mark@example", undefined],
  ["<b>mark@example.com</b>", undefined],
  ["a b@c.com", undefined],
  ['"a"@b.com', undefined],
  ["a@b.c1", undefined],
  [`${"a".repeat(250)}@b.com`, undefined],
])("the email %j is read as %j", (input, email) => {
  expect(emailSchema.safeParse(input).data).toBe(email);
});

test("an email with an apostrophe signs up and signs in", async () => {
  expect((await signup("O'Brien@Acme.com", "Pat O'Brien")).status).toBe(201);
  const res = await signin("o'brien@acme.com");
  expect(res.status).toBe(200);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: res.body.id },
  });
  expect(user.email).toBe("o'brien@acme.com");
});
