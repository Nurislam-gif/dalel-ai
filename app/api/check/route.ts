// Проверки через ИИ для страницы. Ключ OpenAI живёт только на сервере (.env.local), в браузер не уходит.
// checkIds не передан → весь поток (lib/pipeline.ts): все применимые проверки по 4 параллельно, противоречия, сочетания, итог.
// Потолок цены DALEL_MAX_USD (по умолчанию $2 на одно ТЗ, Nur 23.11).
import type { Check, Domain, Pack } from "@/lib/applicability.ts";
import { openAiCaller } from "@/lib/check-ai.ts";
import { analyze } from "@/lib/pipeline.ts";
import { fileCache } from "@/lib/server/file-cache.ts";
import { checkResponse } from "@/lib/response.ts";
import generalPack from "@/packs/general.json";
import fintechPack from "@/packs/fintech.json";
import vagueWords from "@/packs/vague-words.json";
import textRules from "@/packs/text-rules.json";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_CHARS = 200_000;

export async function POST(req: Request) {
  const key = process.env.OPENAI_API_KEY ?? "";
  if (!key.startsWith("sk-")) return Response.json({ error: "Нет ключа OpenAI в .env.local на сервере" }, { status: 500 });
  const body = (await req.json().catch(() => null)) as { text?: string; domain?: Domain; checkIds?: string[] } | null;
  const text = body?.text ?? "";
  if (!text.trim()) return Response.json({ error: "Пустой текст ТЗ" }, { status: 400 });
  if (text.length > MAX_CHARS) return Response.json({ error: `ТЗ длиннее ${MAX_CHARS} символов` }, { status: 400 });

  const general = generalPack as unknown as Pack, fintech = fintechPack as unknown as Pack;
  const checks: Check[] = [...general.checks, ...fintech.checks];
  const model = process.env.DALEL_MODEL ?? "gpt-4.1";
  const maxUsd = Number(process.env.DALEL_MAX_USD ?? "2");
  const a = await analyze(text, "fintech", { // только финтех (Nur 02.12): поле domain из запроса не учитываем
    general, fintech, vagueWords, textRules }, {
    call: openAiCaller(key), model, cache: fileCache(), recheck: process.env.DALEL_RECHECK === "1", maxUsd, checkIds: body?.checkIds,
  });
  return Response.json(checkResponse(a, checks, model, maxUsd, !body?.checkIds?.length)); // по одной проверке итог и вердикт не показываем
}
