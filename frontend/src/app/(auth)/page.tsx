"use client";

import { signIn } from "next-auth/react";
import Link from "next/link";
import GoogleIcon from "@/components/GoogleIcon";
import { useEffect, useState } from "react";
import { sanitizeEmail } from "@/utils/sanitize";
import { useGoogleSignIn } from "@/lib/hooks/useGoogleSignIn";
import DemoButton from "@/components/DemoButton";

export default function SignIn() {
  const [errorMessage, setErrorMessage] = useState("");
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
    } else if (params.has("error")) {
      setErrorMessage("Google sign-in did not complete. Please try again.");
    }
  }, []);

  const handleCredentialSignIn = async (formData: FormData) => {
    const rawEmail = formData.get("email") as string;
    const password = formData.get("password") as string;

    const email = sanitizeEmail(rawEmail);
    if (!email) {
      setErrorMessage("Please enter a valid email address");
      return;
    }

    if (!password) {
      setErrorMessage("Please enter your password");
      return;
    }

    try {
      const res = await signIn("credentials", {
        email: email,
        password: password,
        redirect: false,
      });

      if (res?.error) {
        setErrorMessage(res.error);
      } else if (res?.ok) {
        window.location.href = "/home";
      }
    } catch (error: unknown) {
      console.error("SignIn error:", error);
      if (error instanceof Error) {
        setErrorMessage(error.message || "Failed to sign in");
      } else {
        setErrorMessage("Failed to sign in");
      }
    }
  };

  const handleGoogleSignIn = async () => {
    try {
      await signIn("google", { callbackUrl: "/home" });
    } catch (error: unknown) {
      console.error("Google sign-in error:", error);
      setErrorMessage("Failed to sign in with Google");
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
          <p role="alert" className="text-red-600 text-sm text-center">
            {errorMessage}
          </p>
        )}

        <button
          className="border-1 border-gray-600 rounded-sm p-2 mt-8"
          type="submit"
        >
          Sign In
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
