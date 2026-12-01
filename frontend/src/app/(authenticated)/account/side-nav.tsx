"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { STRIPE_ENABLED } from "@/lib/flags";

const links = [
  { name: "Profile", href: "/account" },
  { name: "Trips", href: "/account/trips" },
  { name: "Appearance", href: "/account/appearance" },
  ...(STRIPE_ENABLED
    ? [{ name: "Support HopIn", href: "/account/donate" }]
    : []),
  { name: "Privacy", href: "/privacy" },
];

export default function SideNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Account">
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {links.map((link) => {
          const active =
            link.href === "/account"
              ? pathname === link.href
              : pathname.startsWith(link.href);
          return (
            <li key={link.name}>
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "block whitespace-nowrap rounded-lg px-3 py-2 font-body text-base",
                  active
                    ? "bg-surface font-semibold text-gray-900 shadow-xs"
                    : "text-gray-600 hover:bg-surface/70 hover:text-gray-900",
                )}
              >
                {link.name}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
