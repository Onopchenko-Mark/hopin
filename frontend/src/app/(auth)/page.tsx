"use client";

import { signIn } from "next-auth/react";
import Link from "next/link";
import GoogleIcon from "@/components/GoogleIcon";
import { useEffect, useRef, useState } from "react";
import { sanitizeEmail } from "@/utils/sanitize";
import { useGoogleSignIn } from "@/lib/hooks/useGoogleSignIn";
import DemoButton from "@/components/DemoButton";

export default function SignIn() {
  const [errorMessage, setErrorMessage] = useState("");
  // A new key remounts the alert, so a repeated message is announced again
  const [errorKey, setErrorKey] = useState(0);
  const showError = (message: string) => {
    setErrorMessage(message);
    setErrorKey((key) => key + 1);
  };
  const [submitting, setSubmitting] = useState(false);
  // Blocks a second submit fired before the disabled button renders
  const inFlight = useRef(false);
  const googleEnabled = useGoogleSignIn();

  // Set when an expired or revoked session was signed out ("demo" for a
  // demo, which has no password to sign in again with), or when a Google
  // sign-in did not complete
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("expired") === "demo") {
      setErrorMessage(
        "Your demo has ended. Start a new one or sign up to keep using HopIn.",
      );
    } else if (params.has("expired")) {
      setErrorMessage("Your session has expired. Please sign in again.");
    } else if (params.get("error") === "GoogleEmail") {
      setErrorMessage(
        "Your Google account's email address cannot be used with HopIn. Please sign up with another email.",
      );
    } else if (params.has("error")) {
      setErrorMessage("Google sign-in did not complete. Please try again.");
    }
  }, []);

  const handleCredentialSignIn = async (formData: FormData) => {
    if (inFlight.current) return;
    setErrorMessage("");
    const rawEmail = formData.get("email") as string;
    const password = formData.get("password") as string;

    const email = sanitizeEmail(rawEmail);
    if (!email) {
      showError("Please enter a valid email address");
      return;
    }

    if (!password) {
      showError("Please enter your password");
      return;
    }

    inFlight.current = true;
    setSubmitting(true);
    try {
      const res = await signIn("credentials", {
        email: email,
        password: password,
        redirect: false,
      });

      // The button stays disabled until the page navigates away
      if (res?.ok && !res.error) {
        // A full page load, so the app starts over with the new session
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/home";
        return;
      }
      showError(res?.error || "Failed to sign in");
    } catch (error: unknown) {
      console.error("SignIn error:", error);
      showError(
        (error instanceof Error && error.message) || "Failed to sign in",
      );
    }
    inFlight.current = false;
    setSubmitting(false);
  };

  const handleGoogleSignIn = async () => {
    try {
      await signIn("google", { callbackUrl: "/home" });
    } catch (error: unknown) {
      console.error("Google sign-in error:", error);
      showError("Failed to sign in with Google");
    }
  };

  return (
    <div className="border-2 rounded-2xl px-10 py-12 flex flex-col content-center w-full max-w-md md:max-w-lg">
      <h1 className="text-center text-xl font-bold pb-8">Sign In</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const formData = new FormData(e.currentTarget);
          handleCredentialSignIn(formData);
        }}
        className="flex flex-col gap-4"
      >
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
          autoComplete="current-password"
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

        <button
          className="border-1 border-gray-600 rounded-sm p-2 mt-8 disabled:opacity-60"
          type="submit"
          disabled={submitting}
        >
          {submitting ? "Signing in..." : "Sign In"}
        </button>
      </form>
      {googleEnabled && (
        <button
          className="border-1 border-gray-600 rounded-sm p-2 mt-4 flex justify-center items-center gap-2"
          onClick={handleGoogleSignIn}
        >
          <GoogleIcon />
          <span>Sign in with Google</span>
        </button>
      )}
      <DemoButton />
      <div className="flex justify-center items-center gap-4 mt-4">
        <p>New member?</p>
        <Link href="/signup" className="font-bold hover:underline">
          Sign Up
        </Link>
      </div>
    </div>
  );
}
