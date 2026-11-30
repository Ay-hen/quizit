import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { FR } from "./fr";
import type { Locale } from "./types";

type Ctx = {
  locale: Locale;
  setLocale: (l: Locale) => void;
  /** English source string in, translated string out. Unknown strings fall back to English. */
  t: (en: string, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<Ctx | null>(null);

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem("qcm.locale");
    if (saved === "fr" || saved === "en") return saved;
  } catch {
    /* storage unavailable */
  }
  return navigator.language?.toLowerCase().startsWith("en") ? "en" : "fr";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    document.documentElement.lang = l;
    try {
      localStorage.setItem("qcm.locale", l);
    } catch {
      /* ignore */
    }
  }, []);

  const t = useCallback(
    (en: string, vars?: Record<string, string | number>) => {
      let out = locale === "fr" ? (FR[en] ?? en) : en;
      if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
      return out;
    },
    [locale],
  );

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}
export const useT = () => useI18n().t;
export const useLocale = () => useI18n().locale;
