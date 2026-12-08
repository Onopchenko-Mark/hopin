import type { Metadata } from "next";
import { Raleway, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import { cookies } from "next/headers";
import "./globals.css";
import AppToaster from "@/components/AppToaster";
import { AppWrapper } from "@/app/(authenticated)/AppWrapper";
import { APP_DESCRIPTION, APP_TITLE, SITE_URL } from "@/lib/site";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

// The preview image is app/opengraph-image.jpg, which Next.js adds to both
// the Open Graph and the Twitter tags. It is a JPEG to stay small: some apps
// (WhatsApp among them) show no preview for an image of a few hundred KB.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: APP_TITLE, template: "%s | HopIn" },
  description: APP_DESCRIPTION,
  // "./" resolves against each page's own path, so every page is its own
  // canonical URL and og:url rather than all of them pointing at the home page
  alternates: { canonical: "./" },
  openGraph: {
    type: "website",
    url: "./",
    siteName: "HopIn",
    title: APP_TITLE,
    description: APP_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: APP_TITLE,
    description: APP_DESCRIPTION,
  },
};

const raleway = Raleway({ subsets: ["latin"], variable: "--font-raleway" });
const sourceSans = Source_Sans_3({
  subsets: ["latin"],
  variable: "--font-source-sans",
});

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Render every page per request: the scripts need the nonce of the
  // request's Content-Security-Policy (see proxy.ts)
  await connection();
  // A chosen theme is rendered in; "system" is left to the CSS media query
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang="en"
      className={`${raleway.variable} ${sourceSans.variable}`}
      data-theme={theme === "system" ? undefined : theme}
    >
      <body>
        <AppToaster />
        <AppWrapper>{children}</AppWrapper>
      </body>
    </html>
  );
}
