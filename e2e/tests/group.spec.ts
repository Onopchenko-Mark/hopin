import { test, expect, newUserPage, signUp } from "./fixtures";

// Two people in two browsers: everything the second one does reaches the
// first over the WebSocket, without a reload
test("a rider joins with the code and the owner removes them, live", async ({
  page: driver,
  browser,
}) => {
  await signUp(driver, "Dana");
  const created = driver.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/groups/",
  );
  await driver.getByRole("button", { name: "Create group" }).click();
  const { joinCode } = await (await created).json();
  await driver.waitForURL(/\/group\//);
  await driver.getByRole("button", { name: "Become the driver" }).click();
  await expect(driver.getByText("You (Driver)")).toBeVisible();
  await expect(
    driver.getByText(joinCode).filter({ visible: true }),
  ).toBeVisible();

  const rider = await newUserPage(browser);
  await signUp(rider, "Riley");
  await rider.getByRole("button", { name: "Join group" }).click();
  await rider.getByLabel("Group code").fill(joinCode);
  await rider.getByRole("button", { name: "Join", exact: true }).click();
  await rider.waitForURL(/\/group\//);
  await expect(
    rider.getByRole("heading", { name: "Members (2)" }),
  ).toBeVisible();

  await expect(driver.getByText("Riley joined the group")).toBeVisible();
  await driver.getByRole("button", { name: "Members" }).click();
  const remove = driver.getByRole("button", {
    name: "Remove Riley from the group",
  });
  await remove.click();
  await driver.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(remove).toBeHidden();

  await rider.waitForURL("/home");
  await expect(
    rider.getByText("You were removed from Dana's group"),
  ).toBeVisible();
  await expect(rider.getByRole("button", { name: "Join group" })).toBeVisible();
  await rider.context().close();
});
