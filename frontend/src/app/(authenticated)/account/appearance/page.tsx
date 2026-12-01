import { cookies } from "next/headers";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import ThemePicker from "./theme-picker";

export default async function Appearance() {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <section className="max-w-2xl bg-surface rounded-xl shadow-xs p-6 flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Appearance</h1>
        <p className="text-gray-600">Choose how HopIn looks on this device.</p>
      </div>
      <ThemePicker initial={theme} />
    </section>
  );
}
