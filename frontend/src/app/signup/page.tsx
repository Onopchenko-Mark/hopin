"use client";
import { signIn } from "next-auth/react";
import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { authApi } from "@/lib/apis/authAPI";
import {
  validateName,
  sanitizeEmail,
  validatePassword,
} from "@/utils/sanitize";
import { useGoogleSignIn } from "@/lib/hooks/useGoogleSignIn";
import { APP_DESCRIPTION } from "@/lib/site";
import DemoButton from "@/components/DemoButton";

// New users go straight to the map: the core of the app is free
const afterSignUp = "/home";

export default function SignUp() {
  const [errorMessage, setErrorMessage] = useState("");
  const googleEnabled = useGoogleSignIn();

  const handleSignUp = async (formData: FormData) => {
    const rawName = formData.get("name") as string;
    const rawEmail = formData.get("email") as string;
    const password = formData.get("password") as string;

    const { name, error: nameError } = validateName(rawName);
    const email = sanitizeEmail(rawEmail);
    const validPassword = validatePassword(password);

    if (nameError) {
      setErrorMessage(nameError);
      return;
    }

    if (!email) {
      setErrorMessage("Please enter a valid email address");
      return;
    }

    if (!validPassword.isValid) {
      setErrorMessage(validPassword.message);
      return;
    }

    try {
      await authApi.signup({ email, password, name });
      const res = await signIn("credentials", {
        email,
        password,
        redirect: false,
        callbackUrl: afterSignUp,
      });
      if (res?.error) {
        setErrorMessage(res.error);
      } else if (res?.ok) {
        window.location.href = afterSignUp; // Manual redirect after successful login
      }
    } catch (err) {
      // authApi.signup rethrows the server's message, e.g. that the email is
      // taken or which rule the password breaks
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to sign up. Please try again.",
      );
    }
  };
  ///
  return (
    <>
      <div className="flex flex-col gap-8 md:flex-row md:gap-20 justify-center items-center flex-1 m-4 md:m-18">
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
              <p role="alert" className="text-red-600 text-sm text-center">
                {errorMessage}
              </p>
            )}

            <button
              className="border-1 border-gray-600 rounded-sm p-2 mt-8"
              type="submit"
            >
              Sign Up
            </button>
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
              <Image
                className="w-1/9"
                src="/google.png"
                alt="Google Logo"
                width={48}
                height={48}
              />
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

        <div className="flex items-center justify-center flex-col gap-12 w-full max-w-md">
          <p className="text-3xl font-bold">Hello!</p>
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
    </>
  );
}
