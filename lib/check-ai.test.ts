// Запуск: npm test. ИИ здесь не вызывается: ответы подставные, проверяем решения кода.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import { aggregate, type PartState } from "./aggregate.ts";
import { checkQuote } from "./evidence.ts";
import { runCheck, judgePart, type CallModel } from "./check-ai.ts";

const agg = JSON.parse(readFileSync("tests/aggregation-cases.json", "utf8")).cases as { parts: PartState[]; result: string }[];
test("Агрегация §11: все 9 случаев из tests/aggregation-cases.json", () => {
  for (const c of agg) assert.equal(aggregate(c.parts), c.result, JSON.stringify(c.parts));
});

const H6 = parseTz(
  "[4.3.3] Сервер хранит идентификаторы запросов двое суток, кроме запросов, отклонённых при проверке формата: их сервер не хранит.\n" +
  "[4.3.4] Если запрос с тем же идентификатором ещё обрабатывается, сервер не проводит его повторно и не возвращает ошибку, а отвечает статусом «в обработке».",
);

test("Цитата: кавычки и пробелы не мешают, выдуманная — не подтверждается", () => {
  assert.equal(checkQuote("отвечает статусом \"в обработке\"", "4.3.4", H6).exists, true);
  assert.equal(checkQuote("сервер хранит ключи 30 дней", "4.3.3", H6).exists, false);
});

test("Цитата не туда: itemId исправляется по тексту", () => {
  assert.equal(checkQuote("Сервер хранит идентификаторы запросов двое суток", "4.3.4", H6).itemId, "4.3.3");
});

test("Цитата отрезала «кроме» → часть не found, а partial", () => {
  const p = judgePart("сколько хранится", { part: "", found: true, itemId: "4.3.3", quote: "Сервер хранит идентификаторы запросов двое суток", relevant: true, sufficient: true, note: null }, H6);
  assert.equal(p.state, "partial");
  assert.match(p.why, /кроме/);
});

test("Цитата отрезала «не» → partial", () => {
  const p = judgePart("x", { part: "", found: true, itemId: "4.3.4", quote: "проводит его повторно", relevant: true, sufficient: true, note: null }, H6);
  assert.equal(p.state, "partial");
});

const F02 = JSON.parse(readFileSync("packs/fintech.json", "utf8")).checks.find((c: { id: string }) => c.id === "F02");
const fake = (answers: unknown[]): CallModel => {
  let n = 0;
  return async () => {
    const a = answers[Math.min(n++, answers.length - 1)];
    if (a instanceof Error) throw a;
    return { content: typeof a === "string" ? a : JSON.stringify(a), inTok: 1000, outTok: 200, model: "fake" };
  };
};

test("Неверный JSON дважды → проверка «не проверено», а не «не найдено»", async () => {
  const r = await runCheck(F02, H6, { call: fake(["{не json", "{не json"]), model: "gpt-4.1-mini" });
  assert.equal(r.state, "not_checked");
  assert.ok(r.parts.every((p) => p.state === "not_checked"));
});

test("Один повтор: первый ответ сломан, второй нормальный", async () => {
  const ok = { parts: F02.parts.map((p: string) => ({ part: p, found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null })), suspiciousText: [] };
  const r = await runCheck(F02, H6, { call: fake([new Error("сеть"), ok]), model: "gpt-4.1-mini" });
  assert.equal(r.state, "not_found");
  assert.equal(r.error, null);
});

test("Выдуманная цитата → часть «не проверено», проверка не found", async () => {
  const parts = F02.parts.map((p: string, i: number) => i === 0
    ? { part: p, found: true, itemId: "4.3.1", quote: "Ключ идемпотентности UUID", relevant: true, sufficient: true, note: null }
    : { part: p, found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null });
  const r = await runCheck(F02, H6, { call: fake([{ parts, suspiciousText: [] }]), model: "gpt-4.1-mini" });
  assert.equal(r.parts[0].state, "not_checked");
  assert.equal(r.state, "not_found");
});

test("Кэш: второй прогон того же ТЗ не вызывает ИИ", async () => {
  const store = new Map<string, string>();
  const cache = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v) };
  let calls = 0;
  const ok = { parts: F02.parts.map((p: string) => ({ part: p, found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null })), suspiciousText: [] };
  const call: CallModel = async () => (calls++, { content: JSON.stringify(ok), inTok: 1, outTok: 1, model: "fake" });
  await runCheck(F02, H6, { call, model: "gpt-4.1-mini", cache });
  const r2 = await runCheck(F02, H6, { call, model: "gpt-4.1-mini", cache });
  assert.equal(calls, 1);
  assert.equal(r2.cached, true);
});

const B7 = parseTz("BR-07. В случае успешного выполнения операции остаток счёта списания уменьшается, а остаток счёта зачисления увеличивается на сумму перевода.\n[4.3.2] Сервер хранит ключи долго.");
const onlyPart = (idx: number, part: object) => ({
  parts: F02.parts.map((p: string, i: number) => i === idx ? { part: p, ...part }
    : { part: p, found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null }),
  suspiciousText: [],
});

test("Перепроверка critical не согласна → часть «неоднозначно», а не «описано» (ошибка mini на ТЗ B, BR-07)", async () => {
  const first = onlyPart(4, { found: true, itemId: "BR-07", quote: "остаток счёта списания уменьшается", relevant: true, sufficient: true, note: null });
  const recheck = { relevant: false, sufficient: false, note: "про остатки, не про защиту от повторного списания" };
  const r = await runCheck(F02, B7, { call: fake([first, recheck]), model: "gpt-4.1-mini", recheck: true });
  assert.equal(r.parts[4].state, "ambiguous");
  assert.equal(r.state, "ambiguous");
});

test("Перепроверка согласна → часть остаётся found", async () => {
  const first = onlyPart(0, { found: true, itemId: "BR-07", quote: "остаток счёта списания уменьшается", relevant: true, sufficient: true, note: null });
  const r = await runCheck(F02, B7, { call: fake([first, { relevant: true, sufficient: true, note: "да" }]), model: "gpt-4.1-mini", recheck: true });
  assert.equal(r.parts[0].state, "found");
});

test("Код-ворота F02: «хранит ключи долго» без числа → partial, перепроверка не нужна", async () => {
  let calls = 0;
  const first = onlyPart(1, { found: true, itemId: "4.3.2", quote: "Сервер хранит ключи долго.", relevant: true, sufficient: true, note: null });
  const call: CallModel = async () => (calls++, { content: JSON.stringify(first), inTok: 1, outTok: 1, model: "fake" });
  const r = await runCheck(F02, B7, { call, model: "gpt-4.1-mini" });
  assert.equal(r.parts[1].state, "partial");
  assert.match(r.parts[1].why, /код-ворота/);
  assert.equal(calls, 1);
});

test("Перепроверка по умолчанию выключена: найденная часть остаётся found без второго вызова", async () => {
  let calls = 0;
  const first = onlyPart(0, { found: true, itemId: "BR-07", quote: "остаток счёта списания уменьшается", relevant: true, sufficient: true, note: null });
  const call: CallModel = async () => (calls++, { content: JSON.stringify(first), inTok: 1, outTok: 1, model: "fake" });
  const r = await runCheck(F02, B7, { call, model: "gpt-4.1" });
  assert.equal(r.parts[0].state, "found");
  assert.equal(calls, 1);
});

import { toFinding } from "./findings.ts";
test("Находка и вопрос: ничего не найдено → «В ТЗ не описано» + вопрос из пакета, адресат ИТ", async () => {
  const none = { parts: F02.parts.map((p: string) => ({ part: p, found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null })), suspiciousText: [] };
  const r = await runCheck(F02, H6, { call: fake([none]), model: "gpt-4.1" });
  const f = toFinding(F02, r)!;
  assert.equal(f.question.to, "ИТ");
  assert.equal(f.finding.severity, "critical");
  assert.equal(f.question.text, "Как повтор запроса защищён от второго списания?");
  assert.equal(f.question.lead, "В ТЗ не описано");
  assert.equal(f.question.expectedAnswerElements[0], "как распознаётся повтор (ключ/ID запроса)");
  assert.equal(f.question.expectedAnswerElements.length, 5);
});

test("Находка: часть найдена с цитатой → вопрос с номером пункта, найденная часть в вопрос не входит", async () => {
  const first = onlyPart(3, { found: true, itemId: "4.3.4", quote: "отвечает статусом «в обработке»", relevant: true, sufficient: true, note: null });
  const r = await runCheck(F02, H6, { call: fake([first]), model: "gpt-4.1" });
  const f = toFinding(F02, r)!;
  assert.ok(f.question.text.startsWith("[4.3.4] Как повтор"));
  assert.equal(f.question.lead, "В ТЗ описано не полностью");
  assert.ok(!f.question.expectedAnswerElements.includes(F02.parts[3]));
});

test("Находка: цитата, которую код отверг как «не про эту часть», на карточку не идёт; пустое поле идёт (CTS 23.11)", async () => {
  const irr = onlyPart(0, { found: true, itemId: "4.3.4", quote: "отвечает статусом «в обработке»", relevant: false, sufficient: false, note: "не про это" });
  const r = await runCheck(F02, H6, { call: fake([irr]), model: "gpt-4.1" });
  assert.equal(r.parts[0].state, "not_found");
  assert.equal(r.parts[0].quote, "отвечает статусом «в обработке»"); // в результате проверки цитата остаётся для разбора
  const f = toFinding(F02, r)!;
  assert.deepEqual(f.finding.quotes, []);
  assert.deepEqual(f.finding.itemIds, []);
  assert.ok(!f.question.text.startsWith("[4.3.4]"));
  assert.equal(f.question.lead, "В ТЗ не описано");
  const A = parseTz(readFileSync("tests/TZ-test-p2p.md", "utf8"));
  const G02 = { ...F02, id: "G02", parts: ["согласующие"] };
  const empty = { parts: [{ part: "согласующие", found: true, itemId: "1.3", quote: "[1.3] Согласующие: —", relevant: true, sufficient: true, note: null }], suspiciousText: [] };
  const r2 = await runCheck(G02, A, { call: fake([empty]), model: "gpt-4.1" });
  assert.equal(r2.parts[0].why, "в пункте поле без значения");
  assert.deepEqual(toFinding(G02, r2)!.finding.itemIds, ["1.3"]);
});

test("Проверка found → ни находки, ни вопроса", async () => {
  const all = { parts: F02.parts.map((p: string) => ({ part: p, found: true, itemId: "4.3.4", quote: "отвечает статусом «в обработке»", relevant: true, sufficient: true, note: null })), suspiciousText: [] };
  const r = await runCheck({ ...F02, id: "X01" }, H6, { call: fake([all]), model: "gpt-4.1" });
  assert.equal(toFinding(F02, r), null);
});

test("Цитата с номером пункта «[1.3] …» и склейка нескольких пунктов подтверждаются (прогон A 18.11: G02, G04, G07)", () => {
  const A = parseTz(readFileSync("tests/TZ-test-p2p.md", "utf8"));
  assert.deepEqual(checkQuote("[1.3] Согласующие: —", "1.3", A), { exists: true, itemId: "1.3", truncated: null });
  const glued = "[4.1.1] Отправитель вводит номер телефона получателя или выбирает его из контактов.\n[4.1.2] Система находит получателя и отображает его ФИО полностью для подтверждения.";
  assert.equal(checkQuote(glued, "4.1.1", A).exists, true);
  assert.equal(checkQuote(glued, "4.1.1", A).itemId, "4.1.1");
  assert.equal(checkQuote("[4.1.1] Отправитель вводит номер телефона.\n[4.1.2] Система списывает деньги дважды.", "4.1.1", A).exists, false);
});

test("Цитата из двух соседних пунктов без меток подтверждается по строкам (прогон B 18.11b: F01, 3.3-3 + 3.3-4)", () => {
  const B = parseTz(readFileSync("tests/TZ-level-B.md", "utf8"));
  const q = "При получении DECLINE операция не выполняется.\nПри получении REVIEW операция переводится в статус ожидания проверки.";
  const r = checkQuote(q, "3.3-3", B);
  assert.equal(r.exists, true);
  assert.equal(r.itemId, "3.3-3");
  assert.equal(checkQuote("При получении DECLINE операция не выполняется.\nПри получении REVIEW деньги возвращаются.", "3.3-3", B).exists, false);
});

test("M20: описано больше половины частей → вопрос только о недостающем, а не весь шаблон", async () => {
  const parts = F02.parts.map((p: string, i: number) => i === 4
    ? { part: p, found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null }
    : { part: p, found: true, itemId: "4.3.4", quote: "отвечает статусом «в обработке»", relevant: true, sufficient: true, note: null });
  const r = await runCheck(F02, H6, { call: fake([{ parts, suspiciousText: [] }]), model: "gpt-4.1" });
  const f = toFinding(F02, r)!;
  assert.ok(f.question.text.startsWith("[4.3.4] Уточните: "), f.question.text);
  assert.ok(f.question.text.includes(F02.parts[4]));
  assert.ok(!f.question.text.includes(F02.parts[0]));
});

test("M17/M37: ответ только по ссылке на внешний документ (external) → «не проверено», а не «описано»", () => {
  const p = judgePart("сколько хранится", { part: "", found: true, itemId: "4.3.3", quote: "Сервер хранит идентификаторы запросов двое суток", relevant: true, sufficient: false, external: true, note: null }, H6);
  assert.equal(p.state, "not_checked");
  assert.match(p.why, /ссылке на документ/);
  const q = judgePart("сколько хранится", { part: "", found: true, itemId: "4.3.3", quote: "Сервер хранит идентификаторы запросов двое суток", relevant: true, sufficient: true, external: false, note: null }, H6);
  assert.notEqual(q.state, "not_checked");
});

// P2 (03.12): перепроверка и для high (все 7 ложных «Описано» PayFlow были у high); medium — без перепроверки.
test("Перепроверка: high перепроверяется, medium — нет", async () => {
  const first = onlyPart(4, { found: true, itemId: "BR-07", quote: "остаток счёта списания уменьшается", relevant: true, sufficient: true, note: null });
  const no = { relevant: false, sufficient: false, note: "не про эту часть" };
  const high = await runCheck({ ...F02, severity: "high" }, B7, { call: fake([first, no]), model: "gpt-4.1-mini", recheck: true });
  assert.equal(high.parts[4].state, "ambiguous");
  const medium = await runCheck({ ...F02, severity: "medium" }, B7, { call: fake([first, no]), model: "gpt-4.1-mini", recheck: true });
  assert.equal(medium.parts[4].state, "found");
  assert.equal(medium.parts[4].recheck, undefined);
});

test("Перепроверка упала (429) → часть «не проверено», а не «снято» (03.12, W01: 24 «снято» при $0)", async () => {
  let calls = 0;
  const first = onlyPart(0, { found: true, itemId: "BR-07", quote: "остаток счёта списания уменьшается", relevant: true, sufficient: true, note: null });
  const call: CallModel = async () => {
    if (calls++ === 0) return { content: JSON.stringify(first), inTok: 1, outTok: 1, model: "fake" };
    throw new Error("OpenAI 429: no credits");
  };
  const r = await runCheck({ ...F02, severity: "critical" }, B7, { call, model: "gpt-4.1-mini", recheck: true });
  assert.equal(r.parts[0].state, "not_checked");
  assert.equal(r.parts[0].recheck, null);
});
