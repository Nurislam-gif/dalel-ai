// Демо-режим (PLAN §7 ядро): сохраняет прогон тестового ТЗ A в demo/p2p.json, страница показывает его кнопкой «Пример» без ИИ.
// БЕСПЛАТНО: берёт ответы ИИ только из кэша .cache/ai. Нет в кэше → не идёт в ИИ, а говорит, какой платный прогон нужен.
// Запуск: npm run save-demo. Пересохранять после смены промпта или пакетов (lib/demo.test.ts напомнит).
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { Check, Pack } from "../lib/applicability.ts";
import { domainFor } from "../lib/applicability.ts";
import type { CallModel } from "../lib/check-ai.ts";
import { analyze } from "../lib/pipeline.ts";
import { parseTz } from "../lib/parse.ts";
import { PROMPT_VERSION } from "../lib/prompts.ts";
import { checkResponse } from "../lib/response.ts";
import { fileCache } from "../lib/server/file-cache.ts";

const file = "tests/TZ-test-p2p.md", out = "demo/p2p.json";
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const packs = { general: json("packs/general.json") as Pack, fintech: json("packs/fintech.json") as Pack, vagueWords: json("packs/vague-words.json"), textRules: json("packs/text-rules.json") };
const text = readFileSync(file, "utf8");
const domain = domainFor(parseTz(text), packs.fintech);
const model = process.env.DALEL_MODEL ?? "gpt-4.1";

let misses = 0;
const cacheOnly: CallModel = async () => { misses++; throw new Error("нет в кэше"); };
const a = await analyze(text, domain, packs, { call: cacheOnly, model, cache: fileCache() });
if (misses) {
  console.log(`${misses} ответов ИИ нет в кэше для ${file}. Демо не сохраняю: в нём были бы «не проверено».`);
  console.log("Нужен платный прогон: npm run check-all -- A  (после «да»)");
  process.exit(2);
}
const checks: Check[] = [...packs.general.checks, ...packs.fintech.checks];
const response = checkResponse(a, checks, model, 0, true);
// Стоимость в демо $0: все ответы из кэша, на экране «Как работал агент» они помечены как кэш.
writeFileSync(out, JSON.stringify({
  about: "Сохранённый прогон тестового ТЗ A (составлено ИИ, не эталон). ИИ при показе не вызывается.",
  file, sha256: createHash("sha256").update(text).digest("hex"), domain, model, promptVersion: PROMPT_VERSION,
  packs: { general: packs.general.version, fintech: packs.fintech.version }, savedAt: new Date().toISOString(),
  text, response,
}, null, 1));
console.log(`Сохранено ${out}: ${file} · ${domain === "fintech" ? "финтех + общие" : "только общие"} · проверок ${response.results.length} · ${a.summary.verdictWhy}`);
