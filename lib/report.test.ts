// Запуск: npm test. Сочетания, противоречия → конфликт, пункты без проверки, пустое значение. ИИ не вызывается.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import type { Check, Pack } from "./applicability.ts";
import type { RunAllRow } from "./run-all.ts";
import { judgePart } from "./check-ai.ts";
import { findCandidates, type Confirmed } from "./contradictions.ts";
import { findCombos, applyConflicts, uncoveredItems } from "./report.ts";
import { summarize } from "./summary.ts";

const checks: Check[] = ["general", "fintech"].flatMap((p) => (JSON.parse(readFileSync(`packs/${p}.json`, "utf8")) as Pack).checks);
const A = parseTz(readFileSync("tests/TZ-test-p2p.md", "utf8"));
const clean = parseTz(readFileSync("tests/TZ-test-p2p-clean.md", "utf8"));
const B = parseTz(readFileSync("tests/TZ-level-B.md", "utf8"));
const row = (id: string, state: RunAllRow["state"]): RunAllRow => {
  const c = checks.find((x) => x.id === id)!;
  return { checkId: id, title: c.title, severity: c.severity, to: c.to, state };
};

test("Сочетание: автоповтор 4.3.1 + F02 не описана → critical «двойное списание» (ключ A, E11)", () => {
  const c = findCombos([row("F02", "not_found")], A).find((x) => x.id === "R-retry");
  assert.ok(c);
  assert.equal(c!.severity, "critical");
  assert.deepEqual(c!.itemIds, ["4.3.1"]);
  assert.ok(c!.checkIds.includes("F02"));
});

test("Чистый двойник: автоповтор с тем же идентификатором и F02 описана → сочетания нет", () => {
  assert.equal(findCombos([row("F02", "found")], clean).filter((x) => x.id === "R-retry").length, 0);
});

test("B: автоповтора в тексте нет → сочетания «автоповтор» нет", () => {
  assert.equal(findCombos([row("F02", "not_found")], B).filter((x) => x.id === "R-retry").length, 0);
});

test("Персональные данные без журнала: F13 открыта и F12 не найдена → high к ИБ", () => {
  const c = findCombos([row("F13", "partial"), row("F12", "not_found")], A).find((x) => x.id === "R-pd-audit");
  assert.equal(c?.to, "ИБ");
  assert.equal(findCombos([row("F13", "partial"), row("F12", "found")], A).filter((x) => x.id === "R-pd-audit").length, 0);
});

test("Подтверждённое противоречие 4.2.1 / 6.3 → F04 «конфликт» с вопросом «какое значение верное» (ключ A, E08)", () => {
  const conf: Confirmed[] = findCandidates(A).map((c) => ({ ...c, conflict: true, evidence: "", costUsd: 0, error: null }));
  const rows = applyConflicts([row("F04", "partial"), row("F02", "not_found")], conf, A);
  assert.equal(rows[0].state, "conflict");
  assert.match(rows[0].question!.text, /^\[4\.2\.1, 6\.3\] Одно значение указано по-разному/);
  assert.equal(rows[1].state, "not_found");
  const s = summarize(rows, checks);
  assert.equal(s.counters.critical, 2);
});

test("ИИ не подтвердил противоречие → проверка остаётся как была", () => {
  const conf: Confirmed[] = findCandidates(A).map((c) => ({ ...c, conflict: false, evidence: "", costUsd: 0, error: null }));
  assert.equal(applyConflicts([row("F04", "partial")], conf, A)[0].state, "partial");
});

test("Критичный риск из сочетания делает вердикт «не готово»", () => {
  const combos = findCombos([row("F02", "not_found")], A);
  assert.equal(summarize([row("F01", "partial")], checks, [], combos).verdict, "not_ready");
});

test("Пункты без проверки: на что никто не сослался", () => {
  const u = uncoveredItems(A, [], [], [], [], ["6-1"]);
  assert.ok(u.includes("4.1.1") && !u.includes("6-1") && !u.some((id) => id.startsWith("§")));
});

test("ТЗ без нумерации: абзацы «§» считаются, иначе «без проверки · 0» на K8 (30.11)", () => {
  const flat = parseTz("Система ведёт учёт.\n\nОтчёты формируются ежемесячно.\n\nДоступ по ролям.");
  assert.ok(flat.length >= 3 && flat.every((i) => i.id.startsWith("§")));
  assert.equal(uncoveredItems(flat, [], [], [], [], []).length, flat.length);
});

test("Пустое значение «Согласующие: —» не засчитывается как ответ (прогон A 18.11, G02)", () => {
  const p = judgePart("согласующие", { part: "", found: true, itemId: "1.3", quote: "[1.3] Согласующие: —", relevant: true, sufficient: true, note: null }, A, "G02");
  assert.equal(p.state, "not_found");
  const ok = judgePart("срок", { part: "", found: true, itemId: "1.4", quote: "Плановый срок запуска: 1 марта 2027 года.", relevant: true, sufficient: true, note: null }, A, "G22");
  assert.equal(ok.state, "found");
});

test("Одновременные списания: только если в ТЗ есть остаток, баланс или лимит (24.11: ложно на D, K7, K8)", () => {
  const f04 = (state: "not_found" | "found"): RunAllRow => ({ ...row("F04", "partial"),
    result: { parts: [{ part: "одновременные списания: как баланс и лимит учитываются при параллельных операциях", state, itemId: null, quote: null, exists: false }] } as never });
  const has = (items: ReturnType<typeof parseTz>) => findCombos([f04("not_found")], items).some((x) => x.id === "R-concurrency");
  assert.ok(has(B)); // остаток счёта есть — вопрос нужен (ключ B)
  assert.ok(has(parseTz("[1] Суточный лимит 500 000 ₸.")));
  assert.ok(!has(parseTz("[1] Счёт выставляется поставщику.\n[2] Оплата счёта по реквизитам.")));
  assert.ok(!has(parseTz("[1] Оператор передаёт платёж в банк.")));
  assert.ok(!findCombos([f04("found")], B).some((x) => x.id === "R-concurrency"));
});
