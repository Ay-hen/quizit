import { useId, useRef, useState } from "react";
import { ApiError, describeError } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useCountdown } from "../../lib/useCountdown";
import type { OtpChallenge } from "../../lib/types";
import { formatClock } from "../../lib/utils";
import { Button, Notice, useToast } from "../../components/ui";
import { OtpInput } from "../../components/OtpInput";

/**
 * The "enter the 6-digit code" form shared by email verification and password recovery:
 * code boxes, expiry countdown, resend with cooldown, and clear errors.
 * `onVerify` must throw when the code is refused; resolving means success.
 */
export function CodeForm({
  email,
  initialResendAt,
  initialExpiresAt,
  submitLabel,
  onVerify,
  onResend,
}: {
  email: string;
  initialResendAt: number;
  initialExpiresAt: number;
  submitLabel: string;
  onVerify: (code: string) => Promise<void>;
  onResend: () => Promise<OtpChallenge>;
}) {
  const t = useT();
  const toast = useToast();
  const statusId = useId();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [round, setRound] = useState(0); // remounts the boxes so focus returns to the first one
  const submitting = useRef(false);
  const resend = useCountdown(initialResendAt);
  const expiry = useCountdown(initialExpiresAt);

  const verify = async (value: string) => {
    if (submitting.current || value.length !== 6) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await onVerify(value);
    } catch (err) {
      setError(describeError(err, t));
      setCode("");
      setRound((r) => r + 1);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const requestNewCode = async () => {
    setResending(true);
    setError(null);
    try {
      const challenge = await onResend();
      resend.startIn(challenge.resendAfterSeconds);
      expiry.startIn(challenge.expiresInSeconds);
      setCode("");
      setRound((r) => r + 1);
      toast("success", t("New code requested. Check your inbox and your spam folder."));
    } catch (err) {
      setError(describeError(err, t));
      if (err instanceof ApiError && err.status === 429) resend.startIn(60);
    } finally {
      setResending(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void verify(code);
      }}
      noValidate
      className="space-y-5"
    >
      <p className="text-sm text-muted">
        {t("We sent a 6-digit code to")} <strong className="break-all text-ink">{email}</strong>
      </p>
      {error && <Notice tone="danger">{error}</Notice>}
      <OtpInput
        key={round}
        value={code}
        onChange={setCode}
        onComplete={(c) => void verify(c)}
        disabled={busy}
        invalid={Boolean(error)}
        autoFocus
        describedBy={statusId}
      />
      <p id={statusId} aria-live="polite" className="text-center text-xs text-muted">
        {expiry.remaining > 0
          ? t("The code expires in {time}.", { time: formatClock(expiry.remaining) })
          : t("This code has expired. Request a new one.")}
      </p>
      <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.length !== 6}>
        {submitLabel}
      </Button>
      <div className="text-center text-sm text-muted">
        {t("Did not get the code?")}{" "}
        <button
          type="button"
          onClick={() => void requestNewCode()}
          disabled={resend.remaining > 0 || resending || busy}
          className="font-semibold text-accent hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
        >
          {resending
            ? t("Sending…")
            : resend.remaining > 0
              ? t("Resend in {s}s", { s: resend.remaining })
              : t("Resend code")}
        </button>
      </div>
    </form>
  );
}
