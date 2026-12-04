import {
  test as base,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

export { expect } from "@playwright/test";

// The stack has no Mapbox token, so the tests answer every Mapbox request:
// the map gets an empty style and everything else (tiles, telemetry) an
// empty response. Nothing reaches Mapbox.
const emptyStyle = {
  version: 8,
  sources: {},
  layers: [
    { id: "land", type: "background", paint: { "background-color": "#eee" } },
  ],
};

// Each browser is a client of its own, as two real users would be: the API
// (behind TRUST_PROXY=1, as in production) reads the client address from
// X-Forwarded-For, so reruns never share its per-address sign-up and demo
// limits
const randomAddress = () =>
  `10.${Array.from({ length: 3 }, () => Math.floor(Math.random() * 256)).join(".")}`;

async function prepare(context: BrowserContext) {
  await context.setExtraHTTPHeaders({ "X-Forwarded-For": randomAddress() });
  await context.route(/^https:\/\/([\w-]+\.)*mapbox\.com\//, (route) => {
    const { pathname } = new URL(route.request().url());
    const headers = { "Access-Control-Allow-Origin": "*" };
    return pathname.startsWith("/styles/v1/")
      ? route.fulfill({ json: emptyStyle, headers })
      : route.fulfill({ status: 204, headers });
  });
  return context;
}

// A second user's browser, for tests with two people
export const newUserPage = async (browser: Browser) =>
  (await prepare(await browser.newContext())).newPage();

export const test = base.extend({
  context: async ({ context }, use) => use(await prepare(context)),
});

export const PASSWORD = "E2e-password-1!";

// A new account on every run, so runs never collide
export const uniqueEmail = (name: string) =>
  `${name.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

// Signs up through the form, which lands on /home
export async function signUp(page: Page, name: string) {
  const email = uniqueEmail(name);
  await page.goto("/signup");
  await page.getByLabel("Username").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign Up", exact: true }).click();
  await page.waitForURL("/home");
  return email;
}

// Signs out from the account window
export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
}
