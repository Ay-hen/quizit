import {
  Award, BarChart3, Binary, BookOpen, BookText, Brain, Code2, Database, Flame, Globe, Languages,
  Network, ShieldCheck, Sigma, Target, Terminal, Trophy, Zap, type LucideIcon,
} from "lucide-react";

// The taxonomy stores lucide icon names; only the ones in use are bundled.
const ICONS: Record<string, LucideIcon> = {
  Award, BarChart3, Binary, BookText, Brain, Code2, Database, Flame, Globe, Languages,
  Network, ShieldCheck, Sigma, Target, Terminal, Trophy, Zap,
};

export function CategoryIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? BookOpen;
  return <Icon className={className} aria-hidden />;
}
