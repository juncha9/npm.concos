import type { ThemePreference } from "@/_defs/types";

const STORAGE_KEY = "concos-theme";

export function loadThemePreference(): ThemePreference {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if(saved === "light" || saved === "dark" || saved === "system") {
        return saved;
    }
    return "system";
}

export function saveThemePreference(preference: ThemePreference): void {
    window.localStorage.setItem(STORAGE_KEY, preference);
}

export function applyThemePreference(preference: ThemePreference): "light" | "dark" {
    const prefersDark = Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const resolved = preference === "system" ? (prefersDark ? "dark" : "light") : preference;
    const html = document.documentElement;
    html.classList.toggle("dark", resolved === "dark");
    html.classList.toggle("light", resolved === "light");
    html.dataset.theme = resolved;
    return resolved;
}
