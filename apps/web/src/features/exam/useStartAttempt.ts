import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { describeError, post } from "../../lib/api";
import { useT, useLocale } from "../../lib/i18n";
import type { AttemptView, CorrectionMode, Difficulty, Mode } from "../../lib/types";
import { useToast } from "../../components/ui";

export type StartRequest =
  | {
      kind: "standard";
      examSlug?: string;
      category?: string;
      subcategory?: string;
      difficulty?: Difficulty;
      questionCount?: number;
      mode: Mode;
      correctionMode: CorrectionMode;
      randomOrder: boolean;
      timeLimitMinutes?: number;
      locale?: "fr" | "en";
    }
  | {
      kind: "adaptive";
      category?: string;
      subcategory?: string;
      questionCount: number;
      mode: Mode;
      correctionMode: CorrectionMode;
      randomOrder: boolean;
      timeLimitMinutes?: number;
      locale?: "fr" | "en";
    }
  | {
      kind: "mistakes";
      category?: string;
      subcategory?: string;
      difficulty?: Difficulty;
      questionCount: number;
      correctionMode: CorrectionMode;
      locale?: "fr" | "en";
    };

function strip<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== "")) as Partial<T>;
}

/** Starts an attempt through the existing endpoints, then opens the exam screen. */
export function useStartAttempt() {
  const navigate = useNavigate();
  const t = useT();
  const locale = useLocale();
  const toast = useToast();

  return useMutation({
    mutationFn: async (req: StartRequest) => {
      const { kind, ...rest } = req;
      const body = strip({ ...rest, locale: req.locale ?? locale });
      if (kind === "adaptive") return post<AttemptView>("/exams/generate", body, { strategy: "adaptive" });
      if (kind === "mistakes") return post<AttemptView>("/mistakes/retry", body);
      return post<AttemptView>("/exams/generate", body);
    },
    onSuccess: (view) => {
      const w = view.warnings?.find((x) => x.code === "FEWER_QUESTIONS_AVAILABLE");
      if (w) toast("info", t("Only {n} questions were available.", { n: w.available }));
      navigate(`/exam/${view.attempt.id}`);
    },
    onError: (err) => toast("danger", describeError(err, t)),
  });
}
