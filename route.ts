import { timingSafeEqual } from "node:crypto";
import { runCycle } from "@/server/services/cycle";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Target for Cloudflare Cron Triggers / GitHub Actions: `Authorization: Bearer $CRON_SECRET`. */
export async function POST(req: Request) {
  if (!process.env.CRON_SECRET) return Response.json({ error: "Cron endpoint disabled (CRON_SECRET not set)" }, { status: 503 });
  if (!authorised(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const result = await runCycle("cron");
  return Response.json({ ok: true, result });
}
