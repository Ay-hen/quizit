import { Navigate } from "react-router-dom";
import { Flag, FolderTree, HelpCircle, ListChecks, ShieldCheck } from "lucide-react";
import { Badge, Card, Notice, PageHeader } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { useAuth } from "../auth/AuthProvider";

type Area = { icon: typeof Flag; title: string; text: string; endpoints: string[] };

/**
 * Admin shell. The backend has an ADMIN role but no admin API yet (docs/api.md, "Not built yet"),
 * so nothing here calls the server. Each area lists the endpoints it needs.
 * The endpoints are proposals for the backend team, not existing routes.
 */
export function Admin() {
  const { user } = useAuth();
  const t = useT();
  if (user && user.role !== "ADMIN") return <Navigate to="/app" replace />;

  const areas: Area[] = [
    { icon: HelpCircle, title: t("Question management"), text: t("Create, edit, deactivate and import questions with both translations."), endpoints: ["GET /api/admin/questions", "POST /api/admin/questions", "PATCH /api/admin/questions/:id", "POST /api/admin/questions/import (JSON/CSV)"] },
    { icon: FolderTree, title: t("Category management"), text: t("Maintain categories, subcategories and their translations."), endpoints: ["POST /api/admin/categories", "PATCH /api/admin/categories/:id", "POST /api/admin/categories/:id/subcategories"] },
    { icon: ListChecks, title: t("Exam management"), text: t("Define exam templates: subcategories, size, difficulty."), endpoints: ["GET /api/admin/exams", "POST /api/admin/exams", "PATCH /api/admin/exams/:id"] },
    { icon: ShieldCheck, title: t("Question validation"), text: t("Review new or imported questions before they go live."), endpoints: ["GET /api/admin/questions?status=pending", "POST /api/admin/questions/:id/approve"] },
    { icon: Flag, title: t("Reported questions"), text: t("Students can already report a question (POST /api/questions/:id/report). Admins need a way to read and resolve reports."), endpoints: ["GET /api/admin/reports", "PATCH /api/admin/reports/:id"] },
  ];

  return (
    <div>
      <PageHeader title={t("Administration")} description={t("Admin tools are prepared but not connected: the backend has no admin API yet.")} />
      <Notice tone="warn">{t("Until the endpoints below exist, content is managed with the scripts in apps/api (seed and validation of the content files).")}</Notice>
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {areas.map((a) => (
          <Card key={a.title} className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted"><a.icon className="h-[18px] w-[18px]" aria-hidden /></span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{a.title}</h2><Badge tone="warn">{t("Backend required")}</Badge></div>
                <p className="mt-1 text-sm text-muted">{a.text}</p>
                <p className="mt-3 text-xs font-semibold">{t("Endpoints needed (proposal)")}</p>
                <ul className="mt-1 space-y-1">{a.endpoints.map((e) => <li key={e}><code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">{e}</code></li>)}</ul>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
