import HopinLogo from "../../components/hopin-logo";
import SiteFooter from "@/components/SiteFooter";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex flex-col">
      <div className="flex items-center p-4 gap-8">
        <HopinLogo />
      </div>
      <div className="grow">{children}</div>
      <SiteFooter />
    </main>
  );
}
