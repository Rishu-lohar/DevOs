"use client";

import * as React from "react";

type Theme = "dark" | "light";
const THEME_STORAGE_KEY = "DevOS-theme";
const LEGACY_THEME_STORAGE_KEY = "DevHub-theme";
const THEME_CHANGE_EVENT = "devos-theme-change";

function readStoredTheme(): Theme {
  const current = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (current === "light" || current === "dark") return current;

  const legacy = window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
  if (legacy === "light" || legacy === "dark") {
    window.localStorage.setItem(THEME_STORAGE_KEY, legacy);
    return legacy;
  }
  return "dark";
}

function subscribeToThemeChanges(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
  };
}

const ThemeContext = React.createContext<{
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggle: () => void;
}>({ theme: "dark", setTheme: () => {}, toggle: () => {} });

export function useTheme() {
  return React.useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = React.useSyncExternalStore(
    subscribeToThemeChanges,
    readStoredTheme,
    (): Theme => "dark",
  );

  React.useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const setTheme = React.useCallback((t: Theme) => {
    window.localStorage.setItem(THEME_STORAGE_KEY, t);
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }, []);
  const toggle = React.useCallback(
    () => setTheme(theme === "dark" ? "light" : "dark"),
    [setTheme, theme],
  );

  const value = React.useMemo(
    () => ({ theme, setTheme, toggle }),
    [theme, setTheme, toggle],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
