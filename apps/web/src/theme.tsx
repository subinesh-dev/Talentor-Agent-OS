import { useEffect, useState } from "react";
import { Palette } from "@phosphor-icons/react";
type Appearance = "dark" | "light" | "system";
const storageKey = "talentor.appearance";
function storedAppearance(): Appearance {
  try {
    const value = localStorage.getItem(storageKey);
    return value === "dark" || value === "system" ? value : "light";
  } catch {
    return "light";
  }
}
export function ThemeControl() {
  const [appearance, setAppearance] = useState<Appearance>(storedAppearance);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const theme =
        appearance === "system"
          ? media.matches
            ? "dark"
            : "light"
          : appearance;
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme === "dark" ? "#101e24" : "#e9f2ef");
    };
    apply();
    try {
      localStorage.setItem(storageKey, appearance);
    } catch {
      /* The theme still works when browser storage is unavailable. */
    }
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [appearance]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey) setAppearance(storedAppearance());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return (
    <label className="theme-control">
      <Palette size={17} aria-hidden="true" />
      <span className="sr-only">Appearance</span>
      <select
        aria-label="Appearance"
        value={appearance}
        onChange={(e) => setAppearance(e.target.value as Appearance)}
      >
        <option value="dark">Dark glass</option>
        <option value="light">Light glass</option>
        <option value="system">System</option>
      </select>
    </label>
  );
}
