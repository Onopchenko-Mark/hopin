import { expect, test } from "vitest";
import nextConfig from "../../next.config";
import robots from "./robots";
import sitemap from "./sitemap";

test("crawlers may read everything and find the public pages", () => {
  expect(robots()).toEqual({
    rules: { userAgent: "*", allow: "/" },
    sitemap: "https://gohopin.dev/sitemap.xml",
  });
  expect(sitemap().map(({ url }) => url)).toEqual([
    "https://gohopin.dev/",
    "https://gohopin.dev/signup",
    "https://gohopin.dev/privacy",
  ]);
});

test("the usual sign-in addresses lead to the sign-in page", async () => {
  expect(await nextConfig.redirects!()).toContainEqual({
    source: "/:path(signin|login)",
    destination: "/",
    permanent: false,
  });
});
