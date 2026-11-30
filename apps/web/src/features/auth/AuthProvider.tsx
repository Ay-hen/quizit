import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, bindSession, refreshSession, setAccessToken } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { applyTheme } from "../../lib/theme";
import type { OtpChallenge, Session, User } from "../../lib/types";

type Status = "loading" | "authed" | "anon";

type AuthCtx = {
  user: User | null;
  status: Status;
  login: (email: string, password: string) => Promise<void>;
  /** Creates the account and emails a code. Does NOT sign in: call verifyEmail with the code. */
  register: (input: { email: string; password: string; name: string }) => Promise<OtpChallenge>;
  verifyEmail: (email: string, code: string) => Promise<void>;
  demo: () => Promise<void>;
  logout: () => Promise<void>;
  setUser: (user: User) => void;
};

const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const { setLocale, locale } = useI18n();
  const qc = useQueryClient();

  const adopt = useCallback(
    (u: User) => {
      setUserState(u);
      setStatus("authed");
      setLocale(u.preferredLocale);
      applyTheme(u.theme);
    },
    [setLocale],
  );

  const clear = useCallback(() => {
    setAccessToken(null);
    setUserState(null);
    setStatus("anon");
    qc.clear();
  }, [qc]);

  useEffect(() => {
    bindSession({ lost: clear, refreshed: (u) => setUserState(u) });
    // Restore the session from the refresh cookie on page load.
    void refreshSession().then((session) => {
      if (session) adopt(session.user);
      else setStatus("anon");
    });
  }, [adopt, clear]);

  const start = useCallback(
    async (path: string, body?: unknown) => {
      const session = await api<Session>(path, { method: "POST", body: body ?? {}, auth: false });
      setAccessToken(session.accessToken);
      qc.clear();
      adopt(session.user);
    },
    [adopt, qc],
  );

  const value = useMemo<AuthCtx>(
    () => ({
      user,
      status,
      login: (email, password) => start("/auth/login", { email, password }),
      register: (input) =>
        api<OtpChallenge>("/auth/register", {
          method: "POST",
          body: { ...input, preferredLocale: locale },
          auth: false,
        }),
      verifyEmail: (email, code) => start("/auth/verify-email", { email, code }),
      demo: () => start("/auth/demo"),
      logout: async () => {
        try {
          await api("/auth/logout", { method: "POST", body: {}, auth: false });
        } finally {
          clear();
        }
      },
      setUser: (u) => {
        setUserState(u);
        applyTheme(u.theme);
      },
    }),
    [user, status, start, clear, locale],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
