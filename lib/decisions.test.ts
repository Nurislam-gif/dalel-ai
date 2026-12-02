// Разбор находок аналитиком: убранное выходит из счётчиков, вердикта и блокирующих.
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
import { applyDecisions, decisionsKey, ownCard, parseItemIds } from "./decisions.ts";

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
async function setup(ids: string[], withHits = true) {
  const rows = await rowsFor(ids);
  const combos = findCombos(rows, A);
  const h = withHits ? hits : [];
  const s = summarize(rows, checks, h, combos);
  return { rows, combos, s, input: { rows, checks, hits: h, combos, cards: buildCards(rows, combos, h, A, s, proj), full: true } };
}

test("Без решений итог совпадает с сервером", async () => {
  const { s, input } = await setup(["F02", "F03", "F09", "G16"]);
  const r = applyDecisions(input, {});
  assert.deepEqual(r.summary, s);
  assert.equal(r.removed.length, 0);
  assert.deepEqual(r.cards.map((c) => c.key), input.cards.map((c) => c.key));
});

test("Убранная критичная проверка выходит из «Критично», блокирующих и списка; есть в убранных с причиной", async () => {
  const { s, input } = await setup(["F09", "F11"], false);
  assert.equal(s.counters.critical, 2);
  const r = applyDecisions(input, { F09: { state: "removed", reason: "other_doc" } });
  assert.equal(r.summary!.counters.critical, 1);
  assert.ok(!r.summary!.blocking.includes("F09"));
  assert.ok(!r.cards.some((c) => c.key === "F09"));
  assert.equal(r.removed[0].key, "F09");
  assert.equal(r.removed[0].blocking, false);
  assert.equal(r.removedShare, "1 из 2");
});

test("Убрать всё критичное → вердикт меняется; убрать риск = убрать и слитую в него F02", async () => {
  const { input } = await setup(["F02"], false);
  assert.equal(input.cards[0].key, "R-retry");
  const r = applyDecisions(input, { "R-retry": { state: "removed", reason: "not_error" } });
  assert.equal(r.summary!.counters.critical, 0);
  assert.notEqual(r.summary!.verdict, "not_ready");
});

test("Убрать карточку текста = убрать её находки кода из вердикта", async () => {
  const { input } = await setup([], true);
  const t = input.cards.find((c) => c.kind === "text" && c.severity === "critical")!;
  const n = (why: string) => Number(why.match(/критичных замечаний к тексту и рисков: (\d+)/)?.[1] ?? 0);
  const before = n(applyDecisions(input, {}).summary!.verdictWhy);
  const after = n(applyDecisions(input, { [t.key]: { state: "removed", reason: "not_relevant" } }).summary!.verdictWhy);
  assert.equal(after, before - t.hitKeys.filter((k) => hits.find((h) => `${h.ruleId}@${h.itemId}` === k)?.severity === "critical").length);
  assert.ok(after < before);
});

test("Изменённый вопрос показывается вместо исходного и помечен; пустая правка не меняет вопрос", async () => {
  const { input } = await setup(["F03"], false);
  const r = applyDecisions(input, { F03: { state: "accepted", question: "  Какой тайм-аут у банка-получателя?  " } });
  const c = r.cards.find((x) => x.key === "F03")!;
  assert.equal(c.question, "Какой тайм-аут у банка-получателя?");
  assert.equal(c.edited, true);
  const r2 = applyDecisions(input, { F03: { state: "accepted", question: "  " } });
  assert.equal(r2.cards.find((x) => x.key === "F03")!.edited, false);
  assert.equal(r2.cards.find((x) => x.key === "F03")!.decision?.state, "accepted");
});

test("Ключ решений зависит от текста", () => {
  assert.equal(decisionsKey("abc"), decisionsKey("abc"));
  assert.notEqual(decisionsKey("abc"), decisionsKey("abd"));
});

test("Свой вопрос: пункты только существующие, цитаты из текста, в счётчики и вердикт не входит", async () => {
  const { s, input } = await setup(["F09"], false);
  const known = A.map((i) => i.id);
  const p = parseItemIds("[1.3], 4.2.1; 99.9 1.3", known);
  assert.deepEqual(p.ids, ["1.3", "4.2.1"]);
  assert.deepEqual(p.unknown, ["99.9"]);
  const own = ownCard({ id: "own-1", to: "ИБ", text: "  Кто владелец ключей шифрования?  ", itemIds: p.ids, severity: "critical" }, new Map(A.map((i) => [i.id, i.text])));
  assert.equal(own.question, "Кто владелец ключей шифрования?");
  assert.equal(own.quotes.length, 2);
  assert.equal(own.source, "аналитик");
  const r = applyDecisions({ ...input, own: [own] }, {});
  assert.deepEqual(r.summary, s);
  assert.equal(r.cards.find((c) => c.key === "own-1")!.blocking, false);
  assert.equal(r.removedShare, "0 из 1");
  assert.equal(r.cards.at(-1)!.key, "own-1", "свой вопрос после проверок той же важности");
});

test("Закрытый ответом вопрос выходит из счётчиков и списка, частичный остаётся с ответом", async () => {
  const { input } = await setup(["F09", "F11"], false);
  const ans = (state: "answered" | "partly_answered") => ({ state, elements: [], conflicts: [], by: "Комплаенс", to: "Комплаенс", costUsd: 0, cached: false, error: null, version: "t" });
  const r = applyDecisions(input, {}, { F09: ans("answered"), F11: ans("partly_answered") });
  assert.equal(r.summary!.counters.critical, 1);
  assert.deepEqual(r.answered.map((c) => c.key), ["F09"]);
  assert.equal(r.cards.find((c) => c.key === "F11")!.answer!.state, "partly_answered");
  const r2 = applyDecisions(input, { F09: { state: "removed", reason: "duplicate" } }, { F09: ans("answered") });
  assert.equal(r2.answered.length, 0);
  assert.equal(r2.removed[0].key, "F09");
});

test("Риск получает «что должно быть в ответе» от слитой проверки (иначе ответ не с чем сверять)", async () => {
  const { input } = await setup(["F02"], false);
  const f02 = checks.find((c) => c.id === "F02")!;
  assert.equal(input.cards[0].key, "R-retry");
  assert.ok(input.cards[0].missing.length >= 3);
  assert.equal(input.cards[0].missing[0], (input.rows[0].question as { expectedAnswerElements: string[] }).expectedAnswerElements[0]);
  assert.ok(f02);
});
