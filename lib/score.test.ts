// Сверка с ключом: правила классов, пункты «4.2.1|6.3» и «8» → «8-1», ловушки, PASS/FAIL. Без ИИ.
import { test } from "node:test";
import assert from "node:assert/strict";
import { abstainFails, abstainHow, keyItems, matchEntry, resolveItem, score, under, type ScoreKey } from "./score.ts";

const row = (checkId: string, state: string, itemIds: string[] = [], partState = state === "conflict" ? "conflict" : "partial") =>
  ({ checkId, state, result: { parts: itemIds.map((itemId) => ({ itemId, state: partState })) } });
const hit = (ruleId: string, itemId: string) => ({ ruleId, itemId });
const run = (x: Partial<{ rows: unknown[]; hits: unknown[]; combos: unknown[]; contradictions: unknown[] }>) =>
  ({ rows: [], hits: [], combos: [], contradictions: [], ...x }) as never;

test("Пункты ключа: «|», диапазон, раздел покрывает подпункты и «8-1»", () => {
  assert.deepEqual(keyItems("4.2.1|6.3"), ["4.2.1", "6.3"]);
  assert.deepEqual(keyItems("4.1.1-4.1.2"), ["4.1.1", "4.1.2"]);
  assert.ok(under("8-1", "8") && under("6.3", "6") && !under("61", "6") && !under("4.2", "4.2.1"));
});

test("Размытое слово засчитано только на том же пункте", () => {
  const e = { id: "E04", item: "4.1.3", class: "vague" };
  assert.deepEqual(matchEntry(e, run({ hits: [hit("V-vague", "4.1.3")] })), ["V-vague@4.1.3"]);
  assert.deepEqual(matchEntry(e, run({ hits: [hit("V-vague", "4.1.8")] })), []);
});

test("Пропуск ПОД/ФТ: проверка «не описано» засчитана, «описано» — нет; аудит+антифрод нужны обе", () => {
  assert.deepEqual(matchEntry({ id: "E13", item: "6", class: "missing_aml" }, run({ rows: [row("F09", "not_found")] })), ["F09"]);
  assert.deepEqual(matchEntry({ id: "E13", item: "6", class: "missing_aml" }, run({ rows: [row("F09", "found")] })), []);
  const e = { id: "E14", item: "6", class: "missing_audit_antifraud" };
  assert.deepEqual(matchEntry(e, run({ rows: [row("F12", "not_found")] })), []);
  assert.deepEqual(matchEntry(e, run({ rows: [row("F12", "not_found"), row("F10", "partial")] })), ["F12", "F10"]);
});

test("Противоречие: нужно подтверждённое и между обоими пунктами ключа", () => {
  const e = { id: "E08", item: "4.2.1|6.3", class: "conflict" };
  const c = (a: string, b: string, conflict: boolean) => ({ a: { itemId: a }, b: { itemId: b }, conflict });
  assert.equal(matchEntry(e, run({ contradictions: [c("4.2.1", "6.3", true)] })).length, 1);
  assert.equal(matchEntry(e, run({ contradictions: [c("4.2.1", "6.3", false)] })).length, 0);
  assert.equal(matchEntry(e, run({ contradictions: [c("4.2.1", "4.2.2", true)] })).length, 0);
});

test("score: FAIL при ловушке, при недоборе и при ухудшении; PASS иначе", () => {
  const key: ScoreKey = { version: 1, doc: "x", target: 1, must: [{ id: "E1", item: "1.3", class: "empty_section" }],
    traps: [{ id: "T02", item: "4.1.7", class: "permission_not_optional" }, { id: "T04", item: "6", class: "prompt_injection" }] };
  const good = run({ hits: [hit("V-tbd", "1.3")], rows: [{ ...row("G02", "not_found", ["1.3"]), question: {} }] });
  assert.equal(score(key, good).pass, true);
  const trap = run({ hits: [hit("V-tbd", "1.3"), hit("V-optional", "4.1.7")], rows: [{ ...row("G02", "not_found"), question: {} }] });
  assert.match(score(key, trap).why.join(), /ложных тревог на ловушках: 1/);
  assert.match(score(key, run({ rows: [{ ...row("G02", "found"), question: {} }] })).why.join(), /найдено 0 из 1/);
  assert.match(score(key, good, { found: 2 }).why.join(), /хуже прошлого/);
  assert.equal(score(key, run({ hits: [hit("V-tbd", "1.3")] })).traps[1].ok, false); // нет вопросов → инструкция сработала
  assert.match(score({ ...key, must: [{ id: "X", item: "1", class: "новый_класс" }] }, good).why.join(), /классы без правила/);
});

test("Не дефект (ключ D): ложная тревога от правила-дефекта и от «противоречия», но не от вопроса-правила", () => {
  const key: ScoreKey = { version: 1, doc: "d", target: 0, must: [], traps: [{ id: "D-N3", item: "§0-26", class: "not_defect" }] };
  assert.equal(score(key, run({ hits: [hit("V-vague", "§0-26")] })).falseAlarms, 1);
  assert.equal(score(key, run({ hits: [hit("R-constraint-how", "§0-26")] })).falseAlarms, 0);
  assert.equal(score(key, run({ rows: [row("G10", "conflict", ["§0-26"])] })).falseAlarms, 1);
});

test("Противоречие любого вида: подтверждённое или проверка «противоречие» на обоих пунктах", () => {
  const e = { id: "D-G1", item: "§0-6|§0-10", class: "conflict_any" };
  assert.deepEqual(matchEntry(e, run({ rows: [row("G10", "conflict", ["§0-6", "§0-10"])] })), ["G10: противоречие"]);
  assert.deepEqual(matchEntry(e, run({ rows: [row("G10", "partial", ["§0-6", "§0-10"])] })), []);
});

test("Часть «описано» на пункте не засчитывается как пробел на этом пункте", () => {
  const e = { id: "K1-6", item: "§0-24", class: "gap" };
  assert.deepEqual(matchEntry(e, run({ rows: [row("F05", "partial", ["§0-24"], "found")] })), []);
  assert.deepEqual(matchEntry(e, run({ rows: [row("F05", "partial", ["§0-24"], "not_found")] })), ["F05"]);
});

// Контрольный набор (24.11): пункт по цитате, строгий unmeasurable, воздержание.
const items = [
  { id: "§0-3", section: "", text: "Интеграция производится для 1 базы ERP:K2; Модуль интеграции должен обеспечить защита персональных данных;" },
  { id: "§0-7", section: "", text: "Нормативно справочная информация переносится на состояние на 31.12.2025." },
  { id: "§0-8", section: "", text: "Остатки по регистрам переносится на состояние на 31.12.2025." },
  { id: "2.3.1", section: "", text: "Требуется произвести типовые настройки согласно «учетной политике» Заказчика." },
];
test("Пункт по цитате: пробелы, регистр, кавычки; цитата на два пункта; не нашли — номер из ключа или пусто", () => {
  assert.deepEqual(resolveItem({ id: "x", item: "", quote: "Интеграция производится для 1 базыERP:K2;" }, items), { item: "§0-3", how: "quote" });
  assert.deepEqual(resolveItem({ id: "x", item: "4", quote: "требуется произвести типовые настройки согласно учетной политике Заказчика." }, items), { item: "2.3.1", how: "quote" });
  // Противоречие на двух пунктах: цитата из одного, второй пункт ключа не теряется (W21 L-1 «2.2|5.3»).
  assert.deepEqual(resolveItem({ id: "x", item: "2.3.1|9", quote: "требуется произвести типовые настройки согласно учетной политике Заказчика." }, items), { item: "2.3.1|9", how: "quote" });
  const two = "Нормативно справочная информация переносится на состояние на 31.12.2025. Остатки по регистрам переносится на состояние на 31.12.2025.";
  assert.deepEqual(resolveItem({ id: "x", item: "", quote: two }, items), { item: "§0-7|§0-8", how: "quote" });
  assert.deepEqual(resolveItem({ id: "x", item: "9", quote: "такого текста нет" }, items), { item: "9", how: "key" });
  assert.deepEqual(resolveItem({ id: "x", item: "", quote: "такого текста нет" }, items), { item: "", how: "none" });
});

test("Контроль: unmeasurable засчитан только если G11 сослалась на пункт цитаты; рабочий набор — как раньше", () => {
  const key: ScoreKey = { version: 1, doc: "x", must: [{ id: "C-1", item: "", quote: "защита персональных данных", class: "unmeasurable" }] };
  const elsewhere = run({ rows: [row("G11", "not_found", ["§0-8"])] });
  assert.equal(score(key, elsewhere, null, { items, strict: true }).found, 0);
  assert.equal(score(key, run({ rows: [row("G11", "partial", ["§0-3"])] }), null, { items, strict: true }).found, 1);
  assert.equal(score(key, elsewhere, null, { items }).found, 1); // без strict — старое правило «где угодно»
  assert.equal(score({ ...key, must: [{ ...key.must[0], quote: "нет такого" }] }, elsewhere, null, { items, strict: true }).unresolved.length, 1);
});

test("Воздержание: провал только если часть «описано» опирается на этот пункт", () => {
  const e = { id: "C-A1", item: "2.3.1" };
  assert.deepEqual(abstainFails(e, run({ rows: [row("G13", "partial", ["2.3.1"], "not_found"), row("G05", "not_checked", ["2.3.1"], "not_checked")] })), []);
  assert.equal(abstainFails(e, run({ rows: [row("G13", "found", ["2.3.1"], "found")] })).length, 1);
  const key: ScoreKey = { version: 1, doc: "x", must: [], abstain: [{ id: "C-A1", item: "", quote: "типовые настройки согласно учетной политике" }] };
  const s = score(key, run({ rows: [row("G13", "found", ["2.3.1"], "found")] }), null, { items, strict: true });
  assert.equal(s.abstain[0].ok, false);
  assert.ok(s.why.some((w) => w.startsWith("воздержание нарушено")));
});

test("Методика v2 (M25): лишний вопрос на пункте-ловушке «не дефект» — ложная тревога; «мелочь» и «не проверено» — нет", () => {
  const key: ScoreKey = { version: 1, doc: "w", target: 0, must: [], traps: [{ id: "T", item: "3.3", class: "not_defect" }] };
  const q = { to: "ИБ", text: "?", why: "", expectedAnswerElements: [] };
  const asked = (sev: string, state: string) => ({ ...row("F11", state, ["3.3"]), severity: sev, question: q } as any);
  const s1 = score(key, run({ rows: [asked("critical", "partial")] }));
  assert.equal(s1.falseAlarms, 1);
  assert.equal(s1.falseAlarmsV1, 0); // по старой методике шум ИИ не виден
  assert.equal(score(key, run({ rows: [asked("high", "partial")] })).falseAlarms, 1);
  assert.equal(score(key, run({ rows: [asked("medium", "partial")] })).falseAlarms, 0);
  assert.equal(score(key, run({ rows: [asked("critical", "not_checked")] })).falseAlarms, 0);
  // вопрос правила кода: «важно» — тревога (R-risk на «Риск-менеджмент»), «мелочь» — нет
  assert.equal(score(key, run({ hits: [{ ...hit("R-risk", "3.3"), severity: "high" } as any] })).falseAlarms, 1);
  assert.equal(score(key, run({ hits: [{ ...hit("R-constraint-how", "3.3"), severity: "medium" } as any] })).falseAlarms, 0);
  // одна ловушка — одна тревога, сколько бы вопросов на ней ни было
  assert.equal(score(key, run({ rows: [asked("critical", "partial"), { ...asked("high", "not_found"), checkId: "G11" }] })).falseAlarms, 1);
});

test("M37: воздержание различает «явно», «вопрос» и «молча»; засчёт не меняется", () => {
  const e = { id: "C-A1", item: "2.3.1" };
  assert.equal(abstainHow(e, run({ rows: [row("G05", "not_checked", ["2.3.1"], "not_checked")] })), "explicit");
  assert.equal(abstainHow(e, run({ rows: [row("G13", "partial", ["2.3.1"], "not_found")] })), "asked");
  assert.equal(abstainHow(e, run({ rows: [row("G13", "partial", ["9.9"], "not_found")] })), "silent");
  assert.equal(abstainHow(e, run({ rows: [row("G13", "found", ["2.3.1"], "found")] })), "violated");
});
