import type { ReactNode } from "react";

// Small quiet label next to a name, e.g. "Host".
const TONES = {
  primary: "bg-primary/10 text-primary-hover",
  secondary: "bg-accent text-secondary",
} as const;

interface BadgeProps {
  tone?: keyof typeof TONES;
  children: ReactNode;
}

function Badge({ tone = "secondary", children }: BadgeProps) {
  return <span className={`inline-flex h-5 items-center rounded-[5px] px-1.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

export default Badge;
