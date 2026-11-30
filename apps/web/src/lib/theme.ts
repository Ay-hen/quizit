import type { ThemePref } from "./types";

export function applyTheme(pref: ThemePref) {
  try {
    localStorage.setItem("qcm.theme", pref);
  } catch {
    /* ignore */
  }
  const dark =
    pref === "DARK" || (pref === "SYSTEM" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function storedTheme(): ThemePref {
  try {
    const t = localStorage.getItem("qcm.theme");
    if (t === "LIGHT" || t === "DARK" || t === "SYSTEM") return t;
  } catch {
    /* ignore */
  }
  return "SYSTEM";
}
