import { test, expect } from "./fixtures";

test("the one-click demo opens a ready-made group and ends with sign-out", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await page.waitForURL(/\/group\//);
  await expect(page.getByText("This is a demo account.")).toBeVisible();
  await expect(page.getByText("You (Driver)")).toBeVisible();

  await page.getByRole("button", { name: "Members" }).click();
  for (const rider of ["Maya Chen", "Sam Okafor", "Priya Patel"]) {
    await expect(
      page.getByRole("button", { name: `Show ${rider} on the map` }),
    ).toBeVisible();
  }

  // A past trip with its fare split
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Trips" }).click();
  const trips = page
    .getByRole("dialog", { name: "Trips" })
    .getByRole("listitem");
  await expect(trips).toHaveCount(1);
  await expect(trips).toContainText("You drove");
  await page.getByRole("button", { name: "Close" }).click();

  // Ending the demo deletes it and signs out
  await page.getByRole("button", { name: "End the demo and sign up" }).click();
  await page.waitForURL("/signup");
  await page.goto("/home");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
});
