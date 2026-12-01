"use client";

import { useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { parseTheme, setTheme } from "@/lib/theme";

const options = [
  {
    value: "system",
    label: "System",
    hint: "Match this device",
    Icon: Monitor,
  },
  { value: "light", label: "Light", hint: "Always light", Icon: Sun },
  { value: "dark", label: "Dark", hint: "Always dark", Icon: Moon },
] as const;

// A chosen theme is on <html>; without one the page follows the device
export default function ThemePicker() {
  const [theme, setChoice] = useState(() =>
    parseTheme(document.documentElement.dataset.theme),
  );
  return (
    <fieldset className="grid max-w-2xl grid-cols-1 gap-3 pt-2 sm:grid-cols-3">
      <legend className="mb-4 text-gray-600">
        Choose how HopIn looks on this device.
      </legend>
      {options.map(({ value, label, hint, Icon }) => (
        <label
          key={value}
          className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-gray-200 p-4 text-center text-gray-800 hover:border-orange-500 has-checked:border-orange-600 has-checked:bg-orange-100 has-focus-visible:outline-2 has-focus-visible:outline-orange-600"
        >
          <input
            type="radio"
            name="theme"
            value={value}
            checked={theme === value}
            onChange={() => {
              setChoice(value);
              setTheme(value);
            }}
            className="sr-only"
          />
          <Icon aria-hidden className="h-6 w-6" />
          <span className="text-lg font-semibold">{label}</span>
          <span className="text-sm text-gray-600">{hint}</span>
        </label>
      ))}
    </fieldset>
  );
}
