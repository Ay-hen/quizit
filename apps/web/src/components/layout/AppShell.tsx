import { useEffect, useState, type FormEvent } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Award,
  Bell,
  Bookmark,
  Compass,
  LayoutDashboard,
  ListX,
  LogOut,
  Menu as MenuIcon,
  Moon,
  PenLine,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import { useAuth } from "../../features/auth/AuthProvider";
import { useI18n } from "../../lib/i18n";
import { applyTheme } from "../../lib/theme";
import { patch } from "../../lib/api";
import type { Locale, User } from "../../lib/types";
import { cn } from "../../lib/utils";
import { Menu, MenuItem } from "../ui";
import { Logo } from "./Logo";

const NAV = [
  { to: "/app", end: true, icon: LayoutDashboard, label: "Overview" },
  { to: "/app/feed", icon: Sparkles, label: "Smart Feed" },
  { to: "/app/exams", icon: Compass, label: "Explore Exams" },
  { to: "/app/practice", icon: PenLine, label: "Practice" },
  { to: "/app/revision", icon: RotateCcw, label: "Revision Center" },
  { to: "/app/mistakes", icon: ListX, label: "My Mistakes" },
  { to: "/app/bookmarks", icon: Bookmark, label: "Bookmarks" },
  { to: "/app/progress", icon: TrendingUp, label: "My Progress" },
  { to: "/app/achievements", icon: Award, label: "Achievements" },
  { to: "/app/settings", icon: SettingsIcon, label: "Settings" },
] as const;

function NavList({ onNavigate, isAdmin }: { onNavigate?: () => void; isAdmin: boolean }) {
  const { t } = useI18n();
  const items = isAdmin ? [...NAV, { to: "/app/admin", icon: ShieldCheck, label: "Admin" }] : NAV;
  return (
    <nav aria-label={t("Main navigation")} className="flex flex-col gap-0.5">
      {items.map(({ to, icon: Icon, label, ...rest }) => (
        <NavLink
          key={to}
          to={to}
          end={"end" in rest ? rest.end : false}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-semibold transition-colors",
              isActive ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-ink",
            )
          }
        >
          <Icon className="h-[18px] w-[18px]" aria-hidden />
          {t(label)}
        </NavLink>
      ))}
    </nav>
  );
}

function Avatar({ user, size = 32 }: { user: User; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  if (user.avatarUrl && !broken) {
    return (
      <img
        src={user.avatarUrl}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="flex items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-fg"
      style={{ width: size, height: size }}
    >
      {initials}
    </span>
  );
}

export function AppShell() {
  const { user, logout, setUser } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => setDrawer(false), [location.pathname]);
  useEffect(() => {
    document.title = "QuizIT";
    window.scrollTo(0, 0);
  }, [location.pathname]);

  if (!user) return null;
  const isDark = document.documentElement.classList.contains("dark");

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/app/exams${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
  };

  const changeLocale = async (l: Locale) => {
    setLocale(l);
    if (!user.isDemo) {
      try {
        const res = await patch<{ user: User }>("/users/me", { preferredLocale: l });
        setUser(res.user);
      } catch {
        /* the choice still applies locally */
      }
    }
  };

  const toggleTheme = async () => {
    const next = isDark ? "LIGHT" : "DARK";
    applyTheme(next);
    setUser({ ...user, theme: next });
    if (!user.isDemo) void patch("/users/me", { theme: next }).catch(() => undefined);
  };

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15.5rem_1fr]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-fg"
      >
        {t("Skip to content")}
      </a>

      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-surface px-3 py-5 lg:flex">
        <Logo to="/app" className="mb-6 px-3" />
        <div className="flex-1 overflow-y-auto">
          <NavList isAdmin={user.role === "ADMIN"} />
        </div>
        {user.isDemo && (
          <p className="mx-1 mt-4 rounded-md bg-warn-soft px-3 py-2 text-xs font-medium text-warn">
            {t("Demo account: profile changes are disabled and data is deleted after 24 hours.")}
          </p>
        )}
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t("Main navigation")}>
          <div className="absolute inset-0 bg-ink/50" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface px-3 py-5 shadow-pop">
            <div className="mb-5 flex items-center justify-between px-3">
              <Logo to="/app" />
              <button aria-label={t("Close")} onClick={() => setDrawer(false)} className="rounded p-2 hover:bg-surface-2">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <NavList isAdmin={user.role === "ADMIN"} onNavigate={() => setDrawer(false)} />
            </div>
          </div>
        </div>
      )}

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface/95 px-3 backdrop-blur sm:gap-3 sm:px-6">
          <button
            aria-label={t("Open menu")}
            onClick={() => setDrawer(true)}
            className="rounded-md p-2 hover:bg-surface-2 lg:hidden"
          >
            <MenuIcon className="h-5 w-5" />
          </button>
          <Logo to="/app" className="lg:hidden [&>span]:hidden sm:[&>span]:inline" />

          <form onSubmit={submitSearch} role="search" className="ml-auto flex-1 sm:ml-4 sm:max-w-md">
            <label className="relative block">
              <span className="sr-only">{t("Search exams and topics")}</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("Search exams and topics")}
                className="h-9 w-full rounded-md border border-line bg-bg pl-9 pr-3 text-sm placeholder:text-muted focus:border-accent"
              />
            </label>
          </form>

          <div className="ml-auto flex items-center gap-1 sm:ml-0">
            <Menu label={t("Language")} trigger={<span className="px-2.5 py-2 text-sm font-bold uppercase">{locale}</span>}>
              {(close) => (
                <>
                  <MenuItem onClick={() => { void changeLocale("fr"); close(); }}>Français</MenuItem>
                  <MenuItem onClick={() => { void changeLocale("en"); close(); }}>English</MenuItem>
                </>
              )}
            </Menu>
            <button
              onClick={() => void toggleTheme()}
              aria-label={isDark ? t("Switch to light theme") : t("Switch to dark theme")}
              className="rounded-md p-2 hover:bg-surface-2"
            >
              {isDark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            <Menu label={t("Notifications")} trigger={<span className="p-2"><Bell className="h-[18px] w-[18px]" /></span>}>
              {() => (
                <p className="w-64 px-3 py-3 text-sm text-muted">
                  {t("Notifications are not available yet. Your streak and achievements are on the Overview page.")}
                </p>
              )}
            </Menu>
            <Menu label={t("Account menu")} trigger={<span className="p-1.5"><Avatar user={user} /></span>}>
              {(close) => (
                <>
                  <div className="px-3 pb-2 pt-1.5">
                    <p className="truncate text-sm font-bold">{user.name}</p>
                    <p className="truncate text-xs text-muted">{user.isDemo ? t("Demo account") : user.email}</p>
                  </div>
                  <div className="my-1 h-px bg-line" />
                  <MenuItem onClick={() => { close(); navigate("/app/settings"); }}>
                    <SettingsIcon className="h-4 w-4" /> {t("Settings")}
                  </MenuItem>
                  <MenuItem danger onClick={() => { close(); void logout().then(() => navigate("/")); }}>
                    <LogOut className="h-4 w-4" /> {t("Log out")}
                  </MenuItem>
                </>
              )}
            </Menu>
          </div>
        </header>

        <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}