import type { ReactNode } from "react";

export function Msg({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <div role="status" className="mb-4 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2 text-sm">{msg}</div>;
}
export function Stat({ label, value, hint, warn }: { label: string; value: ReactNode; hint?: string; warn?: boolean }) {
  return (
    <div className={`card p-4 ${warn ? "!border-amber-500/60" : ""}`}>
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}
export function Panel({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card mb-6 overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">{title}</h2>
        {actions}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}
const COLORS: Record<string, string> = {
  published: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", success: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", reviewed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  pending_review: "bg-amber-500/15 text-amber-700 dark:text-amber-300", pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300", running: "bg-sky-500/15 text-sky-700 dark:text-sky-300", paused: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  failed: "bg-red-500/15 text-red-700 dark:text-red-300", rejected: "bg-red-500/15 text-red-700 dark:text-red-300", duplicate: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
};
export function Badge({ children }: { children: string }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${COLORS[children] ?? "bg-slate-500/15 text-slate-600 dark:text-slate-300"}`}>{children.replace("_", " ")}</span>;
}
export const th = "px-3 py-2 text-start text-xs font-semibold uppercase tracking-wide text-muted";
export const td = "px-3 py-2 align-top text-sm";
