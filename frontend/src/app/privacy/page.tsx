import type { Metadata } from "next";
import HopinLogo from "@/components/hopin-logo";
import SiteFooter from "@/components/SiteFooter";
import PrivacyPolicy from "@/components/PrivacyPolicy";

export const metadata: Metadata = {
  title: "Privacy Policy - HopIn",
  description:
    "What HopIn collects, why, who else receives it and how to delete it.",
};

export default function Privacy() {
  return (
    <main className="min-h-screen flex flex-col">
      <div className="h-16 flex items-center">
        <HopinLogo />
      </div>
      <article className="mx-auto w-full max-w-3xl flex flex-col gap-4">
        <h1 className="pt-4 text-4xl md:text-5xl font-semibold leading-tight tracking-tight">
          Privacy Policy
        </h1>
        <PrivacyPolicy />
      </article>
      <SiteFooter />
    </main>
  );
}
