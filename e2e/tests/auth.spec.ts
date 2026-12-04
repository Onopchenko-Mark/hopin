import { test, expect, PASSWORD, signOut, signUp } from "./fixtures";

const API = `http://localhost:${process.env.BACKEND_PORT ?? 18080}`;

test("signed-out visitors are sent to sign in", async ({ page }) => {
  for (const path of ["/home", "/group/anything"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/");
  }
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("sign out, then sign in again", async ({ page }) => {
  const email = await signUp(page, "Sasha");
  await signOut(page);
  await page.waitForURL("/");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Wrong-password-1!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL("/");

  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL("/home");
  await expect(
    page.getByRole("button", { name: "Sasha Account" }),
  ).toBeVisible();
});

test("coming back after the session ended shows a notice", async ({
  page,
  request,
}) => {
  await signUp(page, "Kai");
  const session = await page.request.get("/api/auth/session");
  const { accessToken } = await session.json();
  // Leave the app, then end the API token behind the browser's session, as
  // its expiry or a sign-out on another device would
  await page.goto("about:blank");
  const out = await request.post(`${API}/api/auth/signout`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(out.ok()).toBe(true);

  await page.goto("/home");
  await expect(page).toHaveURL("/?expired=1");
  await expect(
    page.getByText("Your session has expired. Please sign in again."),
  ).toBeVisible();
  // The browser's session ended as well
  await page.goto("/home");
  await expect(page).toHaveURL("/");
});
