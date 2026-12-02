// Запуск: npm test. Карточки отчёта: слияние, находки кода как вопросы, блокирующие. ИИ не вызывается.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import type { Check, Pack } from "./applicability.ts";
import type { RunAllRow } from "./run-all.ts";
import { runTextRules } from "./text-rules.ts";
import { runCheck, type CallModel } from "./check-ai.ts";
import { toFinding } from "./findings.ts";
import { findCombos } from "./report.ts";
import { summarize } from "./summary.ts";
import { buildCards } from "./cards.ts";

const checks: Check[] = ["general", "fintech"].flatMap((p) => (JSON.parse(readFileSync(`packs/${p}.json`, "utf8")) as Pack).checks);
const A = parseTz(readFileSync("tests/TZ-test-p2p.md", "utf8"));
const hits = runTextRules(A, JSON.parse(readFileSync("packs/vague-words.json", "utf8")), JSON.parse(readFileSync("packs/text-rules.json", "utf8"))).hits;
const none: CallModel = async () => ({ content: JSON.stringify({ parts: Array(10).fill({ part: "", found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null }), suspiciousText: [] }), inTok: 1, outTok: 1, model: "fake" });
async function rowsFor(ids: string[]): Promise<RunAllRow[]> {
  return Promise.all(ids.map(async (id) => {
    const c = checks.find((x) => x.id === id)!;
    const r = await runCheck(c, A, { call: none, model: "gpt-4.1" });
    return { checkId: id, title: c.title, severity: c.severity, to: c.to, state: r.state, result: r, ...(toFinding(c, r) ?? {}) };
  }));
}
const proj = new Set(checks.filter((c) => c.projectQuestion).map((c) => c.id));

test("Вопрос первым: текст карточки начинается с вопроса пакета, «не хватает» отдельно", async () => {
  const rows = await rowsFor(["F03"]);
  const [c] = buildCards(rows, [], [], A, null, proj);
  assert.equal(c.question, checks.find((x) => x.id === "F03")!.question);
  assert.equal(c.lead, "В ТЗ не описано");
  assert.ok(c.missing.length >= 3);
});

test("F02, слитая в риск «автоповтор», не дублируется; риск блокирующий вместо F02", async () => {
  const rows = await rowsFor(["F02", "F03"]);
  const combos = findCombos(rows, A);
  const s = summarize(rows, checks, hits, combos);
  const cards = buildCards(rows, combos, hits, A, s, proj);
  assert.ok(!cards.some((c) => c.key === "F02"));
  const risk = cards.find((c) => c.key === "R-retry")!;
  assert.equal(risk.blocking, true);
  assert.ok(risk.textNotes.some((n) => n.includes("в разумный срок")), "находка кода по 4.3.1 прикреплена к риску");
});

test("Находки кода без карточки становятся вопросами; «пусто» в разделе 8 уходит к G15 по теме", async () => {
  const rows = await rowsFor(["G15"]);
  const cards = buildCards(rows, [], hits, A, null, proj);
  assert.ok(cards.find((c) => c.key === "G15")!.textNotes.some((n) => n.includes("8-1")));
  const t = cards.find((c) => c.key === "T-4.1.3")!;
  assert.equal(t.kind, "text");
  assert.match(t.question, /«быстро»/);
  assert.match(cards.find((c) => c.key === "T-4.1.8")!.question, /полный список/);
});

test("Вопросы о проекте помечены и не блокирующие", async () => {
  const rows = await rowsFor(["G16", "F09"]);
  const s = summarize(rows, checks);
  const cards = buildCards(rows, [], [], A, s, proj);
  const g16 = cards.find((c) => c.key === "G16")!;
  assert.equal(g16.project, true);
  assert.equal(g16.blocking, false);
  assert.equal(cards[0].key, "F09");
});

test("dedupeQuotes: одна цитата на пункт, длинная побеждает", async () => {
  const { dedupeQuotes } = await import("./cards.ts");
  const out = dedupeQuotes([
    { itemId: "3.1", quote: "Лимит 500 000 ₸" },
    { itemId: "3.1", quote: "Лимит 500 000 ₸ в сутки" },
    { itemId: "4.2", quote: "Лимит 500 000 ₸" },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].quote, "Лимит 500 000 ₸ в сутки");
});

test("карточка без ответа ИИ: «Не проверено», а не «Не описано» (K9, 429)", async () => {
  const { cardType, sourceLabel } = await import("../app/ui/shared.ts");
  const base = { key: "F02", kind: "check", title: "t", severity: "critical", to: "a", question: "q", missing: [], itemIds: [], quotes: [],
    why: "", source: "вывод ИИ", textNotes: [], hitKeys: [], merged: [], blocking: false, project: false } as const;
  const parts = (why: string) => [{ part: "p", state: "not_checked", itemId: null, quote: null, why }];
  const noAi = { ...base, state: "not_checked", parts: parts("ИИ не ответил: OpenAI 429") } as any;
  assert.equal(cardType(noAi).label, "Не проверено");
  assert.equal(sourceLabel(noAi), "ИИ не ответил · вопрос по шаблону");
  const badQuote = { ...base, state: "not_checked", parts: parts("цитата не подтвердилась: такого текста в ТЗ нет") } as any;
  assert.equal(sourceLabel(badQuote), "не проверено · вопрос по шаблону");
  const gap = { ...base, state: "not_found", parts: parts("нет") } as any;
  assert.equal(cardType(gap).label, "Не описано");
  assert.equal(sourceLabel(gap), "вывод ИИ · в тексте не найдено"); // цитаты нет — «проверена кодом» было бы неправдой (30.11)
  const quoted = { ...base, state: "partial", parts: [{ part: "p", state: "found", itemId: "1.2", quote: "текст", why: "" }] } as any;
  assert.equal(sourceLabel(quoted), "вывод ИИ · цитата проверена кодом");
  const failed = { ...base, state: "partial", parts: [{ part: "p", state: "not_checked", itemId: "1.2", quote: "выдумка", why: "цитата не подтвердилась" }] } as any;
  assert.equal(sourceLabel(failed), "вывод ИИ · в тексте не найдено");
});
