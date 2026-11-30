import { Link } from "react-router-dom";
import { cn } from "../../lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <img
      src="/logo.png"
      alt=""
      width={32}
      height={32}
      draggable={false}
      className={cn("h-8 w-8 shrink-0 rounded-full", className)}
      aria-hidden
    />
  );
}

export function Logo({ to = "/", className }: { to?: string; className?: string }) {
  return (
    <Link to={to} aria-label="QuizIT" className={cn("flex items-center gap-2.5 font-extrabold tracking-tight", className)}>
      <LogoMark />
      <span className="text-[1.05rem]">
        Quiz<span className="text-muted">IT</span>
      </span>
    </Link>
  );
}