// Платный прогон всего потока агента на одном ТЗ: все применимые проверки + подтверждение противоречий.
// Запуск: npm run check-all -- A   (или B, или путь к файлу ТЗ)
// Модель: DALEL_MODEL (по умолчанию gpt-4.1). Потолок: DALEL_MAX_USD (по умолчанию 2 — $2 на одно ТЗ, Nur 23.11) — после него новые вызовы не запускаются.
// Ответы кэшируются в .cache/ai — повторный прогон того же ТЗ бесплатный.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import type { Pack } from "../lib/applicability.ts";
import { openAiCaller } from "../lib/check-ai.ts";
import { PROMPT_VERSION } from "../lib/prompts.ts";
import { analyze } from "../lib/pipeline.ts";
import { parseTz } from "../lib/parse.ts";
import { domainFrom } from "../lib/applicability.ts";
import { fileCache } from "../lib/server/file-cache.ts";
import { runExists, runPaths } from "../lib/server/run-dir.ts";
import { createHash } from "node:crypto";
import { VERDICT } from "../lib/summary.ts";
import { metricsLines } from "../lib/metrics.ts";

const arg = process.argv[2] ?? "A";
const file = arg === "A" ? "tests/TZ-test-p2p.md" : arg === "B" ? "tests/TZ-level-B.md" : arg;
const key = process.env.OPENAI_API_KEY ?? "";
if (!key.startsWith("sk-")) {
  console.log("Нет ключа: создай .env.local (команда в чате) и запускай через npm run check-all");
  process.exit(1);
}
const model = process.env.DALEL_MODEL ?? "gpt-4.1";
const maxUsd = Number(process.env.DALEL_MAX_USD ?? "2");
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const packs = { general: json("packs/general.json") as Pack, fintech: json("packs/fintech.json") as Pack, vagueWords: json("packs/vague-words.json"), textRules: json("packs/text-rules.json") };

// Контрольный прогон: DALEL_RUN=<метка> → свой кэш и свой файл в .cache/control/<метка>/ (PLAN §9). Без метки — общий кэш .cache/ai.
const label = process.env.DALEL_RUN ?? "";
const run = label ? runPaths(label, file) : null;
if (run && runExists(run.outFile)) {
  console.log(`Прогон «${label}» для ${file} уже есть: ${run.outFile}. Не перезаписываю. Новый прогон — новая метка; посчитать этот — npm run score с DALEL_RUN=${label}.`);
  process.exit(1);
}
const t0 = Date.now();
const a = await analyze(readFileSync(file, "utf8"), domainFrom(process.env.DALEL_DOMAIN, parseTz(readFileSync(file, "utf8")), packs.fintech), packs, { call: openAiCaller(key), model, cache: fileCache(run?.cacheDir), maxUsd, recheck: process.env.DALEL_RECHECK === "1" });
const { rows, items, hits, summary: sm } = a;

const ST: Record<string, string> = {
  found: "Описано", partial: "Частично", not_found: "Не описано", ambiguous: "Неоднозн.", not_checked: "НЕ ПРОВЕРЕНО",
  conflict: "Противоречие", not_applicable: "не применимо", skipped_budget: "не запущено ($)",
};
const short = (s: string | null | undefined, n = 60) => (s ? (s.length > n ? s.slice(0, n - 1) + "…" : s) : "");
console.log(`\n${label ? `КОНТРОЛЬНЫЙ ПРОГОН «${label}» (свой кэш ${run!.cacheDir}) · ` : ""}ТЗ ${arg}: ${file} · пунктов ${items.length} · отрасль ${domainFrom(process.env.DALEL_DOMAIN, items, packs.fintech) === "fintech" ? "финтех + общие" : "только общие"}${process.env.DALEL_DOMAIN ? " (задана DALEL_DOMAIN)" : " (подсказка по словам)"} · модель ${model} · промпт ${PROMPT_VERSION}\n`);
for (const r of rows) {
  if (r.state === "not_applicable") continue;
  const cachedMark = r.result?.cached ? " (кэш)" : "";
  console.log(`${r.checkId.padEnd(4)} ${(ST[r.state] ?? r.state).padEnd(13)} ${r.severity.padEnd(8)} ${short(r.title, 44)}${cachedMark}`);
  for (const p of r.result?.parts ?? []) {
    if (p.state === "not_found" && !p.quote) continue; // «нет в ТЗ» видно по вопросу; печатаем только найденное и спорное
    console.log(`       ${(ST[p.state] ?? p.state).padEnd(12)} ${(p.itemId ?? "-").padEnd(7)} ${short(p.part, 40)} | ${short(p.quote, 50)}`);
  }
  if (r.result?.error) console.log("       ошибка:", r.result.error);
}

console.log(`\nПротиворечия (код нашёл пару, ИИ подтверждает):`);
if (!a.contradictions.length) console.log("   нет кандидатов");
for (const c of a.contradictions) console.log(`   ${c.conflict ? "ПОДТВЕРЖДЕНО" : c.error ? "не проверено" : "не противоречие"} · ${c.param} · ${c.a.itemId} «${c.a.amount.raw}» / ${c.b.itemId} «${c.b.amount.raw}» · ${short(c.evidence, 80)}`);
console.log(`Риски из сочетаний:`);
if (!a.combos.length) console.log("   нет");
for (const c of a.combos) console.log(`   ${c.severity.padEnd(8)} ${c.title} [${c.itemIds.join(", ")}] → ${c.to}${c.checkIds.length ? ` (слито: ${c.checkIds.join(", ")})` : ""}`);
console.log(`Пункты, на которые не сослалась ни одна проверка (${a.uncovered.length}): ${a.uncovered.join(", ")}`);
console.log(`\nТри метрики (не складываются):`);
for (const l of metricsLines(a.metrics)) console.log(`   ${l}`);

const k = sm.counters;
console.log(`\nВердикт: ${VERDICT[sm.verdict]} (${sm.verdictWhy}) · Ваш следующий шаг: ${sm.nextStep}`);
console.log(`Критично ${k.critical} · Требуют ответа ${k.needAnswer} · Без замечаний ${k.clean} · Не проверено ${k.notChecked} · Не применимо ${k.notApplicable} · Вопросы о проекте ${k.project} · замечаний к тексту (код) ${hits.length} · рисков ${a.combos.length}`);
console.log(`Блокирующие: ${sm.blocking.join(", ")}`);
const n = (s: string) => rows.filter((r) => r.state === s).length;
console.log(`\nОписано ${n("found")} · частично ${n("partial")} · не описано ${n("not_found")} · противоречие ${n("conflict")} · неоднозначно ${n("ambiguous")} · не проверено ${n("not_checked")} · не запущено ${n("skipped_budget")}`);
console.log(`Вопросов всего: ${rows.filter((r) => r.question).length} · стоимость $${a.costUsd.toFixed(4)}${a.stoppedByBudget ? ` · ОСТАНОВЛЕНО по потолку $${maxUsd}` : ""} · ${Math.round((Date.now() - t0) / 1000)} с`);

const out = run ? run.outFile : `.cache/runs/${arg.replace(/[^\w.-]/g, "_")}-${model}-${PROMPT_VERSION}${process.env.DALEL_RECHECK === "1" ? "-recheck" : ""}.json`;
mkdirSync(run ? run.dir : ".cache/runs", { recursive: true });
const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
writeFileSync(out, JSON.stringify({ run: label || null, at: new Date().toISOString(), file, sha256, promptVersion: PROMPT_VERSION, packs: { general: packs.general.version, fintech: packs.fintech.version }, model, costUsd: a.costUsd, rows, contradictions: a.contradictions, combos: a.combos, uncovered: a.uncovered, metrics: a.metrics, summary: sm }, null, 2));
console.log(`Полный результат: ${out}`);
