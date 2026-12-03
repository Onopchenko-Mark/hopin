"use client";
import { signIn } from "next-auth/react";
import Link from "next/link";
import GoogleIcon from "@/components/GoogleIcon";
import { useRef, useState } from "react";
import { authApi } from "@/lib/apis/authAPI";
import {
  validateName,
  sanitizeEmail,
  validatePassword,
} from "@/utils/sanitize";
import { useGoogleSignIn } from "@/lib/hooks/useGoogleSignIn";
import DemoButton from "@/components/DemoButton";

// New users go straight to the map: the core of the app is free
const afterSignUp = "/home";

export default function SignUp() {
  const [errorMessage, setErrorMessage] = useState("");
  // A new key remounts the alert, so a repeated message is announced again
  const [errorKey, setErrorKey] = useState(0);
  const showError = (message: string) => {
    setErrorMessage(message);
    setErrorKey((key) => key + 1);
  };
  const [submitting, setSubmitting] = useState(false);
  // Set when the account exists but signing in to it failed
  const [accountCreated, setAccountCreated] = useState(false);
  // Blocks a second submit fired before the disabled button renders
  const inFlight = useRef(false);
  const googleEnabled = useGoogleSignIn();

  const handleSignUp = async (formData: FormData) => {
    if (inFlight.current) return;
    setErrorMessage("");
    const rawName = formData.get("name") as string;
    const rawEmail = formData.get("email") as string;
    const password = formData.get("password") as string;

    const { name, error: nameError } = validateName(rawName);
    const email = sanitizeEmail(rawEmail);
    const validPassword = validatePassword(password);

    if (nameError) {
      showError(nameError);
      return;
    }

    if (!email) {
      showError("Please enter a valid email address");
      return;
    }

    if (!validPassword.isValid) {
      showError(validPassword.message);
      return;
    }

    inFlight.current = true;
    setSubmitting(true);
    try {
      await authApi.signup({ email, password, name });
    } catch (err) {
      // authApi.signup rethrows the server's message, e.g. that the email is
      // taken or which rule the password breaks
      showError(
        err instanceof Error
          ? err.message
          : "Failed to sign up. Please try again.",
      );
      inFlight.current = false;
      setSubmitting(false);
      return;
    }

    // The button stays disabled until the page navigates away. If signing in
    // fails, the account exists anyway, so the form is not offered again: a
    // second sign-up would only say the email is taken.
    let reason = "";
    try {
      const res = await signIn("credentials", {
        email,
        password,
        redirect: false,
        callbackUrl: afterSignUp,
      });
      if (res?.ok && !res.error) {
        // A full page load, so the app starts over with the new session
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = afterSignUp;
        return;
      }
      reason = res?.error ?? "";
    } catch (err) {
      reason = err instanceof Error ? err.message : "";
    }
    setAccountCreated(true);
    showError(
      `Your account was created, but signing you in failed: ${reason || "Please try again."}`,
    );
  };
  return (
    <div className="border-2 rounded-2xl px-10 py-12 flex flex-col content-center w-full max-w-md md:max-w-lg">
      <h1 className="text-center text-xl font-bold pb-8">Sign Up</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const formData = new FormData(e.currentTarget);
          handleSignUp(formData);
        }}
        className="flex flex-col gap-4"
      >
        <input
          type="text"
          id="name"
          name="name"
          aria-label="Username"
          autoComplete="name"
          className="border-b-1 border-gray-400 p-2"
          placeholder="Username"
          required
        />
        <input
          type="email"
          id="email"
          name="email"
          aria-label="Email"
          autoComplete="email"
          className="border-b-1 border-gray-400 p-2"
          placeholder="Email"
          required
        />
        <input
          type="password"
          id="password"
          name="password"
          aria-label="Password"
          autoComplete="new-password"
          placeholder="Password"
          className="border-b-1 border-gray-400 p-2"
          required
        />

        {errorMessage && (
          <p
            key={errorKey}
            role="alert"
            className="text-red-600 text-sm text-center"
          >
            {errorMessage}
          </p>
        )}

        {accountCreated ? (
          <Link
            href="/"
            className="border-1 border-gray-600 rounded-sm p-2 mt-8 text-center font-semibold"
          >
            Go to Sign In
          </Link>
        ) : (
          <button
            className="border-1 border-gray-600 rounded-sm p-2 mt-8 disabled:opacity-60"
            type="submit"
            disabled={submitting}
          >
            {submitting ? "Signing up..." : "Sign Up"}
          </button>
        )}
      </form>
      {googleEnabled && (
        <button
          className="border border-gray-600 rounded-sm p-2 mt-4 flex justify-center items-center gap-2"
          onClick={() => {
            signIn("google", {
              redirect: true,
              callbackUrl: afterSignUp,
            });
          }}
        >
          <GoogleIcon />
          <span>Sign up with Google</span>
        </button>
      )}
      <DemoButton />
      <div className="flex justify-center items-center gap-4 mt-4">
        <p>Already a member?</p>
        <Link href="/" className="font-bold hover:underline">
          Sign In
        </Link>
      </div>
    </div>
  );
}
