// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";

const flags = vi.hoisted(() => ({ STRIPE_ENABLED: false }));
vi.mock("@/lib/flags", () => flags);
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const {
  openAccount,
  closeAccount,
  useAccountTab,
  mayLeave,
  setUnsavedChanges,
} = await import("./accountModal");
const { answer, useQuestion } = await import("./confirm");
const asked = () => useQuestion.getState().asked;
const settle = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  setUnsavedChanges(false);
  useQuestion.setState({ asked: null });
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/home");
});

test("opening adds a history entry that closing steps back over", () => {
  const start = window.history.length;
  openAccount();
  expect(window.location.search).toBe("?account=profile");
  openAccount("trips", "t1");
  expect(window.location.search).toBe("?account=trips&trip=t1");
  openAccount("trips");
  expect(window.location.search).toBe("?account=trips");
  expect(window.history.length).toBe(start + 1);
  // Closing steps back over that entry
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  closeAccount();
  expect(back).toHaveBeenCalledOnce();
});

test("closing a modal opened by a link removes it from the URL", () => {
  window.history.replaceState(
    null,
    "",
    "/home?account=donate&donation=success",
  );
  closeAccount();
  expect(window.location.search).toBe("");
});

test("an unknown tab, or donating without Stripe, shows the profile", () => {
  window.history.replaceState(null, "", "/group/X?account=nope");
  expect(useAccountTab().tab).toBe("profile");
  window.history.replaceState(null, "", "/group/X?account=donate");
  expect(useAccountTab().tab).toBe("profile");
  flags.STRIPE_ENABLED = true;
  expect(useAccountTab().tab).toBe("donate");
  window.history.replaceState(null, "", "/group/X");
  expect(useAccountTab()).toEqual({ tab: null, tripId: null });
});

test("with unsaved changes, leaving the tab asks first", async () => {
  window.history.replaceState({ account: true }, "", "/home?account=profile");
  // Nothing unsaved: nothing to ask
  expect(mayLeave()).toBe(true);
  expect(asked()).toBeNull();

  setUnsavedChanges(true);
  openAccount("profile");
  expect(asked()).toBeNull();
  openAccount("trips");
  expect(asked()?.title).toBe("Discard unsaved changes?");
  answer(asked()!.id, false);
  await settle();
  expect(window.location.search).toBe("?account=profile");

  openAccount("trips");
  answer(asked()!.id, true);
  await settle();
  expect(window.location.search).toBe("?account=trips");
});
