// The user's theme choice. "system" follows the device's setting; the other
// two are kept in a cookie so the server renders the page in them at once.
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "theme";

export const parseTheme = (value?: string): Theme =>
  value === "light" || value === "dark" ? value : "system";

// Saves the choice for a year and applies it without a reload
export const setTheme = (theme: Theme) => {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
};
