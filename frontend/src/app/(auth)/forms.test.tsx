// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { signIn } from "next-auth/react";
import { authApi } from "@/lib/apis/authAPI";
import SignIn from "./page";
import SignUp from "./signup/page";

vi.mock("next-auth/react", () => ({ signIn: vi.fn(), getSession: vi.fn() }));
vi.mock("@/lib/apis/authAPI", () => ({ authApi: { signup: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

const never = () => new Promise<never>(() => {});
const form = () => document.querySelector("form")!;
const submitButton = () =>
  form().querySelector("button[type=submit]") as HTMLButtonElement;
const fill = (fields: Record<string, string>) => {
  for (const [name, value] of Object.entries(fields)) {
    fireEvent.change(form().querySelector(`[name=${name}]`)!, {
      target: { value },
    });
  }
};
const signInForm = (password = "x") => {
  render(<SignIn />);
  fill({ email: "a@b.co", password });
};
const signUpForm = (password = "Str0ng!Passw0rd") => {
  render(<SignUp />);
  fill({ name: "Alice", email: "new@example.com", password });
};

test("sign-in shows it is pending and sends one request on a double submit", () => {
  vi.mocked(signIn).mockReturnValue(never());
  signInForm();
  fireEvent.submit(form());
  fireEvent.submit(form());
  expect(submitButton().disabled).toBe(true);
  expect(submitButton().textContent).toBe("Signing in...");
  expect(signIn).toHaveBeenCalledTimes(1);
});

test("a failed sign-in shows why and can be tried again", async () => {
  vi.mocked(signIn).mockResolvedValue({
    ok: false,
    error: "Invalid email or password",
  } as never);
  signInForm();
  fireEvent.submit(form());
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Invalid email or password",
  );
  expect(submitButton().disabled).toBe(false);
  expect(submitButton().textContent).toBe("Sign In");
});

test("a new sign-in attempt clears the previous message", async () => {
  window.history.replaceState(null, "", "/?expired");
  vi.mocked(signIn).mockReturnValue(never());
  signInForm();
  await screen.findByRole("alert");
  fireEvent.submit(form());
  expect(screen.queryByRole("alert")).toBeNull();
});

// Lets the submit settle; jsdom then logs that it cannot navigate to /home
const settle = async () => {
  await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve));
};

test("a successful sign-in keeps the button disabled while it opens the app", async () => {
  vi.mocked(signIn).mockResolvedValue({ ok: true, error: null } as never);
  signInForm();
  fireEvent.submit(form());
  await settle();
  expect(submitButton().disabled).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a successful sign-up keeps the button disabled while it opens the app", async () => {
  vi.mocked(authApi.signup).mockResolvedValue(undefined as never);
  vi.mocked(signIn).mockResolvedValue({ ok: true, error: null } as never);
  signUpForm();
  fireEvent.submit(form());
  await settle();
  expect(submitButton().disabled).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a sign-in the page refuses sends nothing and stays enabled", () => {
  signInForm("");
  fireEvent.submit(form());
  expect(screen.getByRole("alert").textContent).toBe(
    "Please enter your password",
  );
  expect(submitButton().disabled).toBe(false);
  expect(signIn).not.toHaveBeenCalled();
});

test("sign-up stays pending through both requests on a double submit", async () => {
  let created = () => {};
  vi.mocked(authApi.signup).mockReturnValue(
    new Promise((resolve) => (created = () => resolve(undefined as never))),
  );
  vi.mocked(signIn).mockReturnValue(never());
  signUpForm();
  fireEvent.submit(form());
  fireEvent.submit(form());
  expect(submitButton().disabled).toBe(true);
  expect(submitButton().textContent).toBe("Signing up...");
  created();
  await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
  fireEvent.submit(form());
  expect(authApi.signup).toHaveBeenCalledTimes(1);
  expect(submitButton().disabled).toBe(true);
});

test("a failed sign-up shows why and can be tried again", async () => {
  vi.mocked(authApi.signup).mockRejectedValue(
    new Error("An account with this email already exists"),
  );
  signUpForm();
  fireEvent.submit(form());
  expect((await screen.findByRole("alert")).textContent).toBe(
    "An account with this email already exists",
  );
  expect(submitButton().disabled).toBe(false);
  expect(submitButton().textContent).toBe("Sign Up");
  expect(signIn).not.toHaveBeenCalled();
});

// Screen readers announce an alert when it is inserted, so a repeated message
// must come in a new node
const submitTwice = async (text: string) => {
  fireEvent.submit(form());
  const first = await screen.findByRole("alert");
  expect(first.textContent).toBe(text);
  fireEvent.submit(form());
  await vi.waitFor(() => {
    const second = screen.getByRole("alert");
    expect(second).not.toBe(first);
    expect(second.textContent).toBe(text);
  });
};

test("a repeated sign-in error is announced again", async () => {
  vi.mocked(signIn).mockResolvedValue({
    ok: false,
    error: "Invalid email or password",
  } as never);
  signInForm();
  await submitTwice("Invalid email or password");
  expect(signIn).toHaveBeenCalledTimes(2);
});

test("a repeated sign-in validation error is announced again", async () => {
  render(<SignIn />);
  fill({ email: "bad", password: "x" });
  await submitTwice("Please enter a valid email address");
  expect(signIn).not.toHaveBeenCalled();
});

test("a repeated sign-up error is announced again", async () => {
  vi.mocked(authApi.signup).mockRejectedValue(
    new Error("An account with this email already exists"),
  );
  signUpForm();
  await submitTwice("An account with this email already exists");
});

test("a repeated sign-up validation error is announced again", async () => {
  signUpForm("short");
  await submitTwice("Password must be at least 8 characters long");
});

// Signing up again would only say the email is taken
test.each([
  [
    "says why",
    () =>
      Promise.resolve({
        ok: true,
        error: "Too many failed attempts. Try again later.",
      }),
    "Too many failed attempts. Try again later.",
  ],
  ["throws", () => Promise.reject(new Error("boom")), "boom"],
])(
  "a sign-in after sign-up that %s says the account exists and links to sign in",
  async (_, result, reason) => {
    vi.mocked(authApi.signup).mockResolvedValue(undefined as never);
    vi.mocked(signIn).mockImplementation(result as never);
    signUpForm();
    fireEvent.submit(form());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      `Your account was created, but signing you in failed: ${reason}`,
    );
    expect(submitButton()).toBeNull();
    expect(
      screen.getByRole("link", { name: "Go to Sign In" }).getAttribute("href"),
    ).toBe("/");
    fireEvent.submit(form());
    expect(authApi.signup).toHaveBeenCalledTimes(1);
  },
);
