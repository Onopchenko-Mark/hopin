import Image from "next/image";
import HopinLogo from "@/components/hopin-logo";
import SiteFooter from "@/components/SiteFooter";
import { GoogleSignInProvider } from "@/lib/hooks/useGoogleSignIn";
import { APP_DESCRIPTION } from "@/lib/site";
import AuthHeading from "./AuthHeading";

// Sign in and sign up share this frame, so moving between them swaps only the
// card and the heading. The row is top-aligned: centering it would move
// everything by half the difference in the two cards' heights.
export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen flex flex-col">
      <div className="h-16 flex items-center">
        <HopinLogo />
      </div>
      <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-center md:gap-20 items-center flex-1 m-4 md:m-18">
        {/* Registered only when GOOGLE_CLIENT_ID is set (see api/auth) */}
        <GoogleSignInProvider enabled={!!process.env.GOOGLE_CLIENT_ID}>
          {children}
        </GoogleSignInProvider>
        <div className="flex items-center flex-col gap-12 w-full max-w-md md:pt-12">
          <AuthHeading />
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
