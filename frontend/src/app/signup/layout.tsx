import HopinLogo from "../../components/hopin-logo";
import SiteFooter from "@/components/SiteFooter";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex flex-col">
      <div className="h-16 flex items-center">
        <HopinLogo />
      </div>
      <div className="grow">{children}</div>
      <SiteFooter />
    </main>
  );
}
