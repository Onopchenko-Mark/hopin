// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { authApi } from "@/lib/apis/authAPI";
import { donationApi } from "@/lib/apis/donationAPI";
import { useUserStore } from "@/stores/UserStore";
import Donate from "./DonateTab";

vi.mock("@/lib/apis/authAPI", () => ({
  authApi: { getCurrentUser: vi.fn() },
}));
vi.mock("@/lib/apis/donationAPI", () => ({
  donationApi: { getOptions: vi.fn(), createCheckout: vi.fn() },
}));

const ann = { id: "u1", name: "Ann", color: "#123456" };
const options = (testMode: boolean) => ({
  amounts: [300, 500, 1000],
  currency: "cad",
  testMode,
});
const NOTE =
  "Test mode: no real money moves. Use card 4242 4242 4242 4242, any future date, any CVC.";

beforeEach(() => {
  useUserStore.setState({ user: ann });
  vi.mocked(donationApi.getOptions).mockResolvedValue(options(true));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

test("says plainly that it is a donation that unlocks nothing", async () => {
  render(<Donate />);
  expect(await screen.findByText("$5")).toBeTruthy();
  expect(screen.getByText(/It unlocks no features/)).toBeTruthy();
  expect(screen.getByText(/a permanent crown next to your name/)).toBeTruthy();
});

test.each([
  [true, true],
  [false, false],
])(
  "with a test key (%s) the test card note shows: %s",
  async (testMode, shown) => {
    vi.mocked(donationApi.getOptions).mockResolvedValue(options(testMode));
    render(<Donate />);
    await screen.findByText("$3");
    expect(!!screen.queryByText(NOTE)).toBe(shown);
  },
);

test("tells a demo visitor the crown lasts only as long as the demo", async () => {
  useUserStore.setState({
    user: { ...ann, demoExpiresAt: "2026-12-03T00:00:00.000Z" },
  });
  render(<Donate />);
  expect(await screen.findByRole("radio", { name: "$5" })).toBeTruthy();
  expect(screen.getByText(/as long as the demo lasts/)).toBeTruthy();
  expect(screen.queryByText(/permanent crown/)).toBeNull();
  expect(screen.getByRole("button", { name: /Donate/ })).toBeTruthy();
});

test("with a live key, a demo visitor cannot donate", async () => {
  useUserStore.setState({
    user: { ...ann, demoExpiresAt: "2026-12-03T00:00:00.000Z" },
  });
  vi.mocked(donationApi.getOptions).mockResolvedValue(options(false));
  render(<Donate />);
  expect(
    await screen.findByText(/Donations are not available in the demo/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Donate/ })).toBeNull();
  expect(screen.queryAllByRole("radio")).toHaveLength(0);
});

test("donates the chosen preset through Stripe Checkout", async () => {
  window.history.replaceState(null, "", "/group/ABCD-EF23?account=donate");
  vi.mocked(donationApi.createCheckout).mockReturnValue(new Promise(() => {}));
  render(<Donate />);
  // The middle amount is preselected
  const preset = await screen.findByRole<HTMLInputElement>("radio", {
    name: "$5",
  });
  expect(preset.checked).toBe(true);
  act(() => screen.getByRole("radio", { name: "$10" }).click());
  act(() => screen.getByRole("button", { name: "Donate $10" }).click());
  expect(donationApi.createCheckout).toHaveBeenCalledWith(
    1000,
    "/group/ABCD-EF23",
  );
  expect(
    screen.getByRole("button", { name: "Opening Stripe..." }),
  ).toBeTruthy();
});

test("back from a canceled checkout, says nothing was charged", async () => {
  window.history.replaceState(
    null,
    "",
    "/home?account=donate&donation=canceled",
  );
  render(<Donate />);
  expect(
    await screen.findByText("Donation canceled. Nothing was charged."),
  ).toBeTruthy();
  expect(authApi.getCurrentUser).not.toHaveBeenCalled();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test("back from a paid checkout, thanks the donor and waits for the crown", async () => {
  window.history.replaceState(
    null,
    "",
    "/home?account=donate&donation=success",
  );
  vi.useFakeTimers();
  vi.mocked(authApi.getCurrentUser)
    .mockResolvedValueOnce({ ...ann, isSupporter: false })
    .mockResolvedValue({ ...ann, isSupporter: true });
  render(<Donate />);

  await wait(0);
  expect(screen.getByText(/Thank you for your donation/)).toBeTruthy();
  expect(screen.getByText(/as soon as Stripe confirms/)).toBeTruthy();
  await wait(2000);
  expect(screen.getByText(/Your crown is on/)).toBeTruthy();
  expect(useUserStore.getState().user).toMatchObject({ isSupporter: true });
  await wait(10_000);
  expect(authApi.getCurrentUser).toHaveBeenCalledTimes(2);
});

test("stops waiting for the crown after 30 seconds and says so", async () => {
  window.history.replaceState(
    null,
    "",
    "/home?account=donate&donation=success",
  );
  vi.useFakeTimers();
  vi.mocked(authApi.getCurrentUser).mockResolvedValue(ann);
  render(<Donate />);

  await wait(32_000);
  expect(
    screen.getByText(/Stripe has not confirmed the payment yet/),
  ).toBeTruthy();
  const calls = vi.mocked(authApi.getCurrentUser).mock.calls.length;
  await wait(10_000);
  expect(authApi.getCurrentUser).toHaveBeenCalledTimes(calls);
});
