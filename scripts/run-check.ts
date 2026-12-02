// Платный прогон одной проверки через ИИ на сценариях и тестовых ТЗ.
// Запуск: npm run check -- F02   (то же: node --env-file=.env.local scripts/run-check.ts F02)
// Модель: DALEL_MODEL (по умолчанию gpt-4.1). Перепроверка critical: DALEL_RECHECK=1 (по умолчанию выключена). Ответы кэшируются в .cache/ai — повторный прогон бесплатный.
import { readFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { parseTz } from "../lib/parse.ts";
import { runCheck, openAiCaller, type Cache, type CheckResult } from "../lib/check-ai.ts";

const checkId = process.argv[2] ?? "F02";
const key = process.env.OPENAI_API_KEY ?? "";
if (!key.startsWith("sk-")) {
  console.log("Нет ключа: создай .env.local (команда в чате) и запускай через npm run check");
  process.exit(1);
}
const model = process.env.DALEL_MODEL ?? "gpt-4.1"; // после пути F02 — gpt-4.1 (PLAN §8), обратно не переключаемся
const packs = ["general", "fintech"].map((p) => JSON.parse(readFileSync(`packs/${p}.json`, "utf8")));
const check = packs.flatMap((p) => p.checks).find((c: { id: string }) => c.id === checkId);
if (!check) throw new Error(`нет проверки ${checkId}`);

mkdirSync(".cache/ai", { recursive: true });
const cache: Cache = {
  get: async (k) => (existsSync(`.cache/ai/${k}.json`) ? readFileSync(`.cache/ai/${k}.json`, "utf8") : null),
  set: async (k, v) => writeFileSync(`.cache/ai/${k}.json`, v),
};
const call = openAiCaller(key);

type Case = { id: string; check: string; text: string; expect: Record<string, string> | string; checkState?: string };
const scen = (JSON.parse(readFileSync("tests/scenario-tests.json", "utf8")).cases as Case[]).filter((c) => c.check === checkId);
const runs: { name: string; text: string; expect?: Case }[] = [
  ...scen.map((c) => ({ name: c.id, text: c.text.replace(/ \[/g, "\n["), expect: c })),
  { name: "ТЗ A", text: readFileSync("tests/TZ-test-p2p.md", "utf8") },
  { name: "ТЗ B", text: readFileSync("tests/TZ-level-B.md", "utf8") },
];

const short = (s: string | null) => (s ? (s.length > 70 ? s.slice(0, 67) + "…" : s) : "");
let cost = 0, pass = 0, total = 0;
for (const r of runs) {
  const items = parseTz(r.text);
  const res: CheckResult = await runCheck(check, items, { call, model, cache, recheck: process.env.DALEL_RECHECK === "1" });
  cost += res.costUsd;
  let verdict = "";
  if (r.expect) {
    total++;
    const e = r.expect.expect;
    const wantParts: (string | undefined)[] = typeof e === "string" ? check.parts.map(() => "found") : check.parts.map((p: string) => e[p]);
    const okParts = res.parts.every((p, i) => !wantParts[i] || p.state === wantParts[i]);
    const ok = okParts && (!r.expect.checkState || res.state === r.expect.checkState);
    if (ok) pass++;
    verdict = ok ? "  ОК" : `  НЕ СОВПАЛО (ждали ${r.expect.checkState ?? ""}: ${wantParts.join(", ")})`;
  }
  console.log(`\n== ${r.name}: ${res.state}${res.cached ? " (ответ из кэша)" : ""} · ${res.ms} мс · $${res.costUsd.toFixed(4)}${verdict}`);
  if (res.error) console.log("   ошибка:", res.error);
  res.parts.forEach((p, i) => console.log(`   ${i + 1}. ${p.state.padEnd(11)} ${(p.itemId ?? "-").padEnd(7)} ${short(p.quote)}  — ${p.why}`));
  if (res.suspiciousText.length) console.log("   подозрительный текст:", res.suspiciousText.map(short).join(" | "));
}
console.log(`\nСценарии: ${pass} из ${total} совпали · модель ${model} · всего $${cost.toFixed(4)}`);
