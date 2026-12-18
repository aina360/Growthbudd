/**
 * Small building blocks the dedicated report pages share: a titled section
 * with an action slot (exports), and a headline figure. Server-safe — no
 * hooks — so a server page renders them directly.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";

export function ReportSection({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="print:break-inside-avoid">
      <CardHeader title={title} action={action} />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

const TONES = {
  good: "text-success",
  bad: "text-destructive",
  warn: "text-warning",
  muted: "text-muted-foreground",
} as const;
export type KpiTone = keyof typeof TONES;

export function ReportKpi({
  label,
  value,
  sub,
  icon: Icon,
  tone,
  href,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: LucideIcon;
  tone?: KpiTone;
  href?: string;
}) {
  const inner = (
    <div className="card-surface p-4 h-full">
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">{label}</span>
        {Icon && <Icon className="size-4 text-muted-foreground" />}
      </div>
      <div className={`text-xl font-bold mt-2 tabular-nums tracking-tight ${tone ? TONES[tone] : "text-foreground"}`}>{value}</div>
      {sub && <div className="text-2xs text-muted-foreground mt-1">{sub}</div>}
    </div>
  );
  return href ? (
    <Link href={href} className="block hover:opacity-90 transition-opacity">
      {inner}
    </Link>
  ) : (
    inner
  );
}
