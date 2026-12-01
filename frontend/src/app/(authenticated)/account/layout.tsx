"use client";
import SideNav from "./side-nav";

// The account pages scroll below the header: a menu on the left (tabs on
// top on phones) and the page beside it
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <main className="w-full flex-1 min-h-0 overflow-y-auto bg-gray-50 p-0">
      <div className="mx-auto max-w-5xl flex flex-col gap-6 px-4 py-6 md:flex-row md:gap-10 md:px-8 md:py-10">
        <div className="shrink-0 md:w-44">
          <SideNav />
        </div>
        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </main>
  );
}
