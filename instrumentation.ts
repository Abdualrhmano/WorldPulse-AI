/**
 * Server boot hook: seeds the registry (first run only) and starts the optional in-process scheduler.
 * Set INTERNAL_SCHEDULER=off when an external cron (Cloudflare Cron Trigger, GitHub Actions) calls
 * POST /api/cron/run instead. Nothing here runs on visitor requests.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { ensureSeed } = await import("@/server/services/seed");
  const { runCycle } = await import("@/server/services/cycle");
  try {
    await ensureSeed();
  } catch (e) {
    console.error("[worldpulse] seed skipped:", e instanceof Error ? e.message : e);
  }
  if (process.env.INTERNAL_SCHEDULER === "off") return;
  const tick = (trigger: "startup" | "cron") => {
    runCycle(trigger).catch((e) => console.error("[worldpulse] cycle failed:", e instanceof Error ? e.message : e));
  };
  setTimeout(() => tick("startup"), 8000);
  const timer = setInterval(() => tick("cron"), 10 * 60 * 1000);
  timer.unref?.();
}
