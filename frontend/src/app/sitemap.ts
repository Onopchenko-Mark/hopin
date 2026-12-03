import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// The pages anyone can open; the rest need a sign-in
export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/signup", "/privacy"].map((path) => ({
    url: `${SITE_URL}${path}`,
  }));
}
