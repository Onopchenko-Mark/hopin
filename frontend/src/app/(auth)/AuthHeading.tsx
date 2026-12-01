"use client";

import { usePathname } from "next/navigation";

export default function AuthHeading() {
  return (
    <p className="text-2xl md:text-3xl font-bold">
      {usePathname() === "/signup" ? "Hello!" : "Welcome Back!"}
    </p>
  );
}
