// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { signIn } from "next-auth/react";
import { groupApi } from "@/lib/apis/groupAPI";
import DemoButton from "./DemoButton";

vi.mock("next-auth/react", () => ({
  signIn: vi.fn(),
  getSession: vi.fn(async () => ({ accessToken: "t" })),
}));
vi.mock("@/lib/apis/groupAPI", () => ({
  groupApi: { getUserGroup: vi.fn(async () => ({ id: "ABCD-EFGH" })) },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const button = () => screen.getByRole("button") as HTMLButtonElement;

test("starts a demo through its own sign-in, without a form", async () => {
  vi.mocked(signIn).mockResolvedValue({ ok: true } as never);
  render(<DemoButton />);
  expect(button().textContent).toBe("Try the demo");
  expect(screen.getByText(/deleted after 24 hours/)).toBeTruthy();
  fireEvent.click(button());
  expect(button().disabled).toBe(true);
  expect(signIn).toHaveBeenCalledExactlyOnceWith("demo", { redirect: false });
  // Then it opens the demo's group
  await vi.waitFor(() => expect(groupApi.getUserGroup).toHaveBeenCalled());
});

// NextAuth reports a refused sign-in with an error, whatever ok says
test.each([false, true])(
  "says why the demo could not start, and can be tried again (ok: %s)",
  async (ok) => {
    vi.mocked(signIn).mockResolvedValue({
      ok,
      error: "Too many people are trying the demo right now.",
    } as never);
    render(<DemoButton />);
    fireEvent.click(button());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too many people are trying the demo right now.",
    );
    expect(button().disabled).toBe(false);
  },
);
