import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/layout/AppShell";
import { FullScreenLoader, GuestOnly, RequireAuth } from "./components/layout/Guards";
import { ButtonLink } from "./components/ui";
import { useT } from "./lib/i18n";

const page = <K extends string>(loader: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(async () => ({ default: (await loader())[name] }));

const Landing = page(() => import("./features/landing/Landing"), "Landing");
const LoginPage = page(() => import("./features/auth/AuthPages"), "LoginPage");
const RegisterPage = page(() => import("./features/auth/AuthPages"), "RegisterPage");
const VerifyEmailPage = page(() => import("./features/auth/AuthPages"), "VerifyEmailPage");
const ForgotPasswordPage = page(() => import("./features/auth/AuthPages"), "ForgotPasswordPage");
const ResetCodePage = page(() => import("./features/auth/AuthPages"), "ResetCodePage");
const ResetPasswordPage = page(() => import("./features/auth/AuthPages"), "ResetPasswordPage");
const Dashboard = page(() => import("./features/dashboard/Dashboard"), "Dashboard");
const SmartFeed = page(() => import("./features/feed/SmartFeed"), "SmartFeed");
const Explore = page(() => import("./features/explore/Explore"), "Explore");
const CategoryPage = page(() => import("./features/explore/CategoryPage"), "CategoryPage");
const Configure = page(() => import("./features/explore/Configure"), "Configure");
const Practice = page(() => import("./features/explore/Practice"), "Practice");
const ExamRunner = page(() => import("./features/exam/ExamRunner"), "ExamRunner");
const Results = page(() => import("./features/exam/Results"), "Results");
const Revision = page(() => import("./features/revision/Revision"), "Revision");
const Mistakes = page(() => import("./features/mistakes/Mistakes"), "Mistakes");
const Bookmarks = page(() => import("./features/bookmarks/Bookmarks"), "Bookmarks");
const Analytics = page(() => import("./features/analytics/Analytics"), "Analytics");
const Achievements = page(() => import("./features/achievements/Achievements"), "Achievements");
const Settings = page(() => import("./features/settings/Settings"), "Settings");
const Admin = page(() => import("./features/admin/Admin"), "Admin");

function NotFound() {
  const t = useT();
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 text-center">
      <h1 className="text-2xl font-extrabold">{t("Page not found")}</h1>
      <p className="mt-2 text-sm text-muted">{t("This page does not exist or was moved.")}</p>
      <ButtonLink to="/" className="mt-6">
        {t("Back to home")}
      </ButtonLink>
    </div>
  );
}

export function App() {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
        </Route>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/forgot-password/verify" element={<ResetCodePage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        <Route element={<RequireAuth />}>
          {/* The exam screen is outside the shell on purpose: nothing competes with the questions. */}
          <Route path="/exam/:id" element={<ExamRunner />} />
          <Route path="/app" element={<AppShell />}>
            <Route index element={<Dashboard />} />
            <Route path="feed" element={<SmartFeed />} />
            <Route path="exams" element={<Explore />} />
            <Route path="exams/configure" element={<Configure />} />
            <Route path="exams/:slug" element={<CategoryPage />} />
            <Route path="practice" element={<Practice />} />
            <Route path="results/:id" element={<Results />} />
            <Route path="revision" element={<Revision />} />
            <Route path="mistakes" element={<Mistakes />} />
            <Route path="bookmarks" element={<Bookmarks />} />
            <Route path="progress" element={<Analytics />} />
            <Route path="achievements" element={<Achievements />} />
            <Route path="settings" element={<Settings />} />
            <Route path="admin" element={<Admin />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
