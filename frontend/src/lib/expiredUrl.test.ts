import { expect, test } from "vitest";
import { expiredUrl, isDemoToken } from "./expiredUrl";

const token = (payload: object) =>
  `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;

test("a demo token ends on the demo-ended page", () => {
  const demo = token({ demo: true, id: "v" });
  expect(isDemoToken(demo)).toBe(true);
  expect(expiredUrl(demo)).toBe("/?expired=demo");
});

// "??>" and "???" encode to "Pz8-" and "Pz8_", and the length needs padding
test("base64url characters and missing padding are read", () => {
  expect(isDemoToken(token({ demo: true, n: "??>" }))).toBe(true);
  expect(isDemoToken(token({ demo: true, n: "???a" }))).toBe(true);
});

test.each([
  token({ id: "u" }),
  token({ demo: "yes" }),
  "t",
  "",
  undefined,
  "h.%%%.s",
  `h.${Buffer.from("not json").toString("base64url")}.s`,
])("anything else (%s) is an ordinary session", (accessToken) => {
  expect(isDemoToken(accessToken)).toBe(false);
  expect(expiredUrl(accessToken)).toBe("/?expired=1");
});
