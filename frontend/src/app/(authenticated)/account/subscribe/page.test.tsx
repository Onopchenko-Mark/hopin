// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const active = { subscriptionStatus: "active", subscribed: true };
const inactive = { subscriptionStatus: "inactive", subscribed: false };
const detail = {
  name: "standard",
  interval: "month",
  amount: "5.00",
  nextBillingDate: "2026-12-30T00:00:00.000Z",
  startDate: "2026-11-30T00:00:00.000Z",
};

test("shows the plan of an active subscriber", async () => {
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue(active);
  vi.mocked(subscriptionApi.getSubscriptionDetail).mockResolvedValue(detail);
  render(<Subscribe />);
  expect(await screen.findByText(/Next payment of \$5.00/)).toBeTruthy();
});

test("offers a plan to a user without a subscription", async () => {
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue(inactive);
  render(<Subscribe />);
  expect(await screen.findByText("Subscribe Now")).toBeTruthy();
  expect(screen.getByText(/HopIn is free to use/)).toBeTruthy();
  expect(subscriptionApi.getSubscriptionDetail).not.toHaveBeenCalled();
});

test("sends a subscriber whose payment failed to the portal", async () => {
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue({
    subscriptionStatus: "past_due",
    subscribed: false,
  });
  render(<Subscribe />);
  expect(await screen.findByText(/Your subscription is past due/)).toBeTruthy();
  expect(screen.getByText("Manage Subscription")).toBeTruthy();
  expect(screen.queryByText("Subscribe Now")).toBeNull();
});

test("a failed load ends the spinner without offering a plan", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue(active);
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
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue(inactive);
  render(<Subscribe />);
  await screen.findByText("Subscribe Now");
  expect(useUserStore.getState().user).toEqual({
    id: "u1",
    name: "Ann",
    color: "#123456",
  });
});

// Back from Stripe Checkout before the webhook has landed
const backFromCheckout = () => {
  window.history.replaceState(null, "", "/account/subscribe?checkout=success");
  vi.useFakeTimers();
};
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test("after checkout, waits for the webhook instead of offering the plan again", async () => {
  backFromCheckout();
  vi.mocked(userApi.getSubscriptionStatus)
    .mockResolvedValueOnce(inactive)
    .mockResolvedValueOnce(inactive)
    .mockResolvedValue(active);
  vi.mocked(subscriptionApi.getSubscriptionDetail).mockResolvedValue(detail);
  render(<Subscribe />);

  await wait(0);
  expect(screen.getByText(/Confirming your payment/)).toBeTruthy();
  expect(screen.queryByText("Subscribe Now")).toBeNull();
  await wait(2000);
  expect(screen.getByText(/Confirming your payment/)).toBeTruthy();
  await wait(2000);
  expect(screen.getByText(/Next payment of \$5.00/)).toBeTruthy();
  expect(userApi.getSubscriptionStatus).toHaveBeenCalledTimes(3);
});

test("after checkout, stops waiting after 30 seconds and says so", async () => {
  backFromCheckout();
  vi.mocked(userApi.getSubscriptionStatus).mockResolvedValue(inactive);
  render(<Subscribe />);

  await wait(28_000);
  expect(screen.getByText(/Confirming your payment/)).toBeTruthy();
  await wait(4000);
  expect(
    screen.getByText(/Stripe has not confirmed your payment yet/),
  ).toBeTruthy();
  expect(screen.getByText("Check again")).toBeTruthy();
  const calls = vi.mocked(userApi.getSubscriptionStatus).mock.calls.length;
  await wait(10_000);
  expect(userApi.getSubscriptionStatus).toHaveBeenCalledTimes(calls);
});
