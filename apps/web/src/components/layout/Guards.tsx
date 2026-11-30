import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../features/auth/AuthProvider";
import { PageSkeleton } from "../ui";

export function FullScreenLoader() {
  return (
    <div className="mx-auto max-w-5xl p-8">
      <PageSkeleton rows={1} />
    </div>
  );
}

export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullScreenLoader />;
  if (status === "anon") return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

export function GuestOnly() {
  const { status } = useAuth();
  if (status === "loading") return <FullScreenLoader />;
  if (status === "authed") return <Navigate to="/app" replace />;
  return <Outlet />;
}
