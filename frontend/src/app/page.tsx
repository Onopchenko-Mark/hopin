"use client";

import HopinLogo from "@/components/hopin-logo";
import { signIn } from "next-auth/react";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useState } from "react";
import { sanitizeEmail } from "@/utils/sanitize";
import { useGoogleSignIn } from "@/lib/hooks/useGoogleSignIn";
import { APP_DESCRIPTION } from "@/lib/site";
import SiteFooter from "@/components/SiteFooter";
import DemoButton from "@/components/DemoButton";

export default function SignIn() {
  const [errorMessage, setErrorMessage] = useState("");
  const googleEnabled = useGoogleSignIn();

  // Set when an expired or revoked session was signed out
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("expired")) {
      setErrorMessage("Your session has expired. Please sign in again.");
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
    <main className="min-h-screen flex flex-col">
      <div className="h-16 flex items-center">
        <HopinLogo />
      </div>
      <div className="flex flex-col gap-8 md:flex-row md:gap-20 justify-center items-center flex-1 m-4 md:m-18">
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
              <Image
                className="w-1/9"
                src="/google.png"
                alt="Google Logo"
                width={48}
                height={48}
              />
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
        <div className="flex items-center justify-center flex-col gap-12 w-full max-w-md">
          <p className="text-2xl md:text-3xl font-bold">Welcome Back!</p>
          <Image
            className="w-2/3"
            src="/destination.png"
            alt="Destination Image"
            width={250}
            height={250}
            priority
          />
          <p className="text-center text-lg">{APP_DESCRIPTION}</p>
        </div>
      </div>
      <SiteFooter />
    </main>
  );
}
