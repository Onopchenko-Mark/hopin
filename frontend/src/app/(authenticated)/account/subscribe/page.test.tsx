// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { userApi } from "@/lib/apis/userAPI";
import { subscriptionApi } from "@/lib/apis/subscriptionAPI";
import { useUserStore } from "@/stores/UserStore";
import Subscribe from "./page";

vi.mock("@/lib/apis/userAPI", () => ({
  userApi: { getSubscriptionStatus: vi.fn() },
}));
vi.mock("@/lib/apis/subscriptionAPI", () => ({
  subscriptionApi: { getSubscriptionDetail: vi.fn() },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("shows the plan of an active subscriber", async () => {
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue("active");
  vi.mocked(subscriptionApi.getSubscriptionDetail).mockResolvedValue({
    name: "standard",
    interval: "month",
    amount: "5.00",
    nextBillingDate: "2026-12-30T00:00:00.000Z",
    startDate: "2026-11-30T00:00:00.000Z",
  });
  render(<Subscribe />);
  expect(await screen.findByText(/Next payment of \$5.00/)).toBeTruthy();
});

test("offers a plan to a user without a subscription", async () => {
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue("inactive");
  render(<Subscribe />);
  expect(await screen.findByText("Subscribe Now")).toBeTruthy();
  expect(subscriptionApi.getSubscriptionDetail).not.toHaveBeenCalled();
});

test("a failed load ends the spinner without offering a plan", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue("active");
  vi.mocked(subscriptionApi.getSubscriptionDetail).mockRejectedValue(
    new Error("500"),
  );
  render(<Subscribe />);
  expect(
    await screen.findByText(/Could not load your subscription/),
  ).toBeTruthy();
  expect(screen.queryByText("Subscribe Now")).toBeNull();
});

test("leaves the user in the store untouched", async () => {
  const user = { id: "u1", name: "Ann", color: "#123456" };
  useUserStore.setState({ user });
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue("inactive");
  render(<Subscribe />);
  await screen.findByText("Subscribe Now");
  expect(useUserStore.getState().user).toEqual({
    id: "u1",
    name: "Ann",
    color: "#123456",
  });
});
