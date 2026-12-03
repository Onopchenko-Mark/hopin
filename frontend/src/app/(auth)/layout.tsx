import Image from "next/image";
import { MapPinned, Receipt, Route } from "lucide-react";
import HopinLogo from "@/components/hopin-logo";
import SiteFooter from "@/components/SiteFooter";
import DemoButton from "@/components/DemoButton";
import { GoogleSignInProvider } from "@/lib/hooks/useGoogleSignIn";
import { SOURCE_URL } from "@/lib/site";
import demoLight from "./demo-light.jpg";
import demoDark from "./demo-dark.jpg";

const FEATURES = [
  {
    Icon: MapPinned,
    title: "A live map for the group",
    text: "Everyone in the ride sees the driver and each other move on one shared map.",
  },
  {
    Icon: Route,
    title: "One route past every pickup",
    text: "The driver gets directions through each rider's pickup and drop-off, in an order they can change.",
  },
  {
    Icon: Receipt,
    title: "A fair split of every trip",
    text: "The fuel cost of each leg is shared by whoever was in the car, and the driver ticks off who paid.",
  },
];

const SHOT =
  "w-full max-w-6xl h-auto rounded-xl border border-gray-200 shadow-lg";
const SHOT_SIZES = "(min-width: 80rem) 72rem, 100vw";
const SHOT_ALT =
  "A driver's group in the demo: the route through three pickups and drop-offs in Toronto, beside the list of stops";

// Sign in and sign up share this frame, so moving between them swaps only the
// card. It first says what HopIn is, for visitors who have never seen it. The
// row is top-aligned: centering it would move everything by half the
// difference in the two cards' heights.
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
      <div className="flex flex-col gap-12 md:flex-row md:items-start md:justify-center md:gap-20 items-center m-4 md:mx-18 md:mt-10">
        <section className="flex flex-col gap-6 w-full max-w-md md:max-w-lg">
          <h1 className="font-heading text-4xl md:text-5xl font-bold tracking-tight text-gray-900">
            Plan carpools on a live map
          </h1>
          <p className="text-lg text-gray-600">
            Start a group, share its code with friends, and plan the ride
            together.
          </p>
          <ul className="flex flex-col gap-5">
            {FEATURES.map(({ Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="shrink-0 h-fit rounded-lg bg-orange-100 p-2 text-orange-700">
                  <Icon aria-hidden size={22} />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">
                    {title}
                  </h2>
                  <p className="text-gray-600">{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <DemoButton />
          <p className="text-sm text-gray-600">
            Built by Mark Onopchenko -{" "}
            <a
              href={SOURCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-gray-800"
            >
              source on GitHub
            </a>
          </p>
        </section>
        {/* Registered only when GOOGLE_CLIENT_ID is set (see api/auth) */}
        <GoogleSignInProvider enabled={!!process.env.GOOGLE_CLIENT_ID}>
          {children}
        </GoogleSignInProvider>
      </div>
      {/* What the demo opens on, in the theme the page is in */}
      <figure className="flex-1 mx-4 mt-12 md:mx-18 md:mt-20 flex flex-col items-center gap-3">
        <Image
          src={demoLight}
          alt={SHOT_ALT}
          sizes={SHOT_SIZES}
          className={`${SHOT} dark:hidden`}
        />
        <Image
          src={demoDark}
          alt={SHOT_ALT}
          sizes={SHOT_SIZES}
          className={`${SHOT} hidden dark:block`}
        />
        <figcaption className="text-sm text-gray-600">
          The demo: you drive a group of three riders across Toronto.
        </figcaption>
      </figure>
      <SiteFooter />
    </main>
  );
}
