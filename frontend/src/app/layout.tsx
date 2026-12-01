import type { Metadata } from "next";
import { Raleway, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import { cookies } from "next/headers";
import "./globals.css";
import AppToaster from "@/components/AppToaster";
import { AppWrapper } from "@/app/(authenticated)/AppWrapper";
import { APP_DESCRIPTION } from "@/lib/site";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export const metadata: Metadata = {
  title: "HopIn",
  description: APP_DESCRIPTION,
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
  // request's Content-Security-Policy (see middleware.ts)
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
