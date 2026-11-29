/**
 * Cloudflare Workers AI client (REST). Free tier: 10 000 "neurons" per day (verify at
 * developers.cloudflare.com/workers-ai/platform/pricing – there is no automatic billing: the free
 * allocation simply stops and the API returns an error, which we convert into a pause).
 *
 * Credentials come only from server-side env vars CF_ACCOUNT_ID / CF_API_TOKEN.
 * All calls are metered through the usage layer and refused when the budget is exhausted.
 */
import { AI_DEFAULTS } from "@/config/app";
import { addUsage, aiStatus, pauseAiUntilReset } from "@/server/services/usage";

export class AiUnavailableError extends Error {}

const textModel = () => process.env.AI_TEXT_MODEL || AI_DEFAULTS.textModel;
const translationModel = () => process.env.AI_TRANSLATION_MODEL || AI_DEFAULTS.translationModel;

/** Conservative neuron estimate: ~3 chars per token, priced like the default text model. */
export function estimateNeurons(inChars: number, outChars: number): number {
  const inTok = inChars / 3;
  const outTok = outChars / 3;
  return Math.ceil((inTok * AI_DEFAULTS.neuronsPerMInput + outTok * AI_DEFAULTS.neuronsPerMOutput) / 1e6);
}

async function run(model: string, body: unknown, inChars: number): Promise<any> {
  const st = await aiStatus();
  if (!st.available) throw new AiUnavailableError(st.reason ?? "AI unavailable");
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(process.env.CF_ACCOUNT_ID!)}/ai/run/${model}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  await addUsage("ai_requests");
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json: any = await res.json().catch(() => ({}));
    const errCode = json?.errors?.[0]?.code;
    const errMsg: string = json?.errors?.[0]?.message ?? "";
    // 429 or the documented "daily free allocation" error => pause until the allocation resets.
    if (res.status === 429 || errCode === 4006 || /daily free allocation|neurons/i.test(errMsg)) {
      await pauseAiUntilReset();
      await addUsage("ai_failures");
      throw new AiUnavailableError("Workers AI free allocation exhausted – paused until reset");
    }
    if (!res.ok || json?.success === false) {
      await addUsage("ai_failures");
      throw new Error(`Workers AI error ${res.status}: ${errMsg || "unknown"}`.slice(0, 300));
    }
    const result = json.result ?? {};
    const out = typeof result === "string" ? result : (result.response ?? result.translated_text ?? result.choices?.[0]?.message?.content ?? "");
    await addUsage("ai_units", estimateNeurons(inChars, String(out).length));
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export async function aiChat(system: string, user: string, maxTokens = 350): Promise<string> {
  const result = await run(
    textModel(),
    { messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: maxTokens, temperature: 0.1 },
    system.length + user.length,
  );
  const out = result.response ?? result.choices?.[0]?.message?.content ?? "";
  return typeof out === "string" ? out : JSON.stringify(out);
}

export async function aiTranslate(text: string, from: string, to: string): Promise<string> {
  const result = await run(translationModel(), { text, source_lang: from, target_lang: to }, text.length);
  return String(result.translated_text ?? "").trim();
}
