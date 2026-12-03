import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import HopinLogo from "@/components/hopin-logo";
import SiteFooter from "@/components/SiteFooter";
import DemoButton from "@/components/DemoButton";

export const metadata: Metadata = { title: "Page not found" };

// NextAuth's session cookie, __Secure- over https and split into .0, .1, ...
// when large
const SESSION_COOKIE = /^(__Secure-)?next-auth\.session-token(\.\d+)?$/;

export default async function NotFound() {
  // Starting a demo would replace a signed-in user's session
  const signedIn = (await cookies())
    .getAll()
    .some(({ name }) => SESSION_COOKIE.test(name));
  return (
    <main className="min-h-screen flex flex-col">
      <div className="h-16 flex items-center">
        <HopinLogo />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center gap-6 m-4 text-center">
        <p className="font-semibold text-orange-700">404</p>
        <h1 className="font-heading text-4xl font-bold tracking-tight text-gray-900">
          Page not found
        </h1>
        <p className="max-w-md text-lg text-gray-600">
          There is nothing at this address. The link may be mistyped, or the
          page may have moved.
        </p>
        <div className="flex w-full max-w-xs flex-col gap-4">
          {!signedIn && <DemoButton />}
          <Link
            href="/"
            className="rounded-lg border-2 border-gray-300 px-6 py-3 font-semibold text-gray-900 hover:bg-gray-100"
          >
            {signedIn ? "Back to HopIn" : "Go to the home page"}
          </Link>
        </div>
      </div>
      <SiteFooter />
    </main>
  );
}
