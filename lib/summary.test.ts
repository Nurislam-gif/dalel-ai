// Запуск: npm test. Итог: счётчики и вердикт (PLAN §6). ИИ не вызывается.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Check, Pack } from "./applicability.ts";
import type { RunAllRow } from "./run-all.ts";
import type { TextHit } from "./text-rules.ts";
import { summarize } from "./summary.ts";

const g = JSON.parse(readFileSync("packs/general.json", "utf8")) as Pack;
const f = JSON.parse(readFileSync("packs/fintech.json", "utf8")) as Pack;
const checks: Check[] = [...g.checks, ...f.checks];
const row = (id: string, state: RunAllRow["state"], question = OPEN_STATES.has(state)): RunAllRow => {
  const c = checks.find((x) => x.id === id)!;
  return { checkId: id, title: c.title, severity: c.severity, to: c.to, state, ...(question ? { question: { text: "?" } as never } : {}) };
};
const OPEN_STATES = new Set(["partial", "not_found", "ambiguous", "conflict"]);
const hit = (severity: TextHit["severity"]) => ({ severity } as TextHit);

test("Флаг projectQuestion стоит у G16, G17, G22 и только у них", () => {
  assert.deepEqual(checks.filter((c) => c.projectQuestion).map((c) => c.id).sort(), ["G16", "G17", "G22"]);
});

test("Каждая проверка ровно в одном счётчике; вопросы о проекте отдельно", () => {
  const rows = [row("F02", "not_found"), row("F01", "partial"), row("G16", "not_found"), row("G22", "found"), row("F14", "not_applicable"), row("F03", "not_checked"), row("G19", "found")];
  const s = summarize(rows, checks);
  assert.deepEqual(s.counters, { critical: 1, needAnswer: 1, clean: 2, notChecked: 1, notApplicable: 1, project: 1 });
  const sum = Object.values(s.counters).reduce((a, b) => a + b, 0);
  assert.equal(sum, rows.length);
});

test("Вердикт: открытая critical → «не готово»; только вопросы о проекте → «готово»", () => {
  assert.equal(summarize([row("F02", "not_found")], checks).verdict, "not_ready");
  assert.equal(summarize([row("F01", "partial")], checks).verdict, "ready_with_questions");
  assert.equal(summarize([row("G16", "not_found"), row("G17", "partial"), row("F02", "found")], checks).verdict, "ready");
});

test("Вердикт: critical не проверена или критичное замечание к тексту → «не готово»", () => {
  assert.equal(summarize([row("F02", "not_checked")], checks).verdict, "not_ready");
  assert.equal(summarize([row("F02", "skipped_budget")], checks).verdict, "not_ready");
  assert.equal(summarize([row("F02", "found")], checks, [hit("critical")]).verdict, "not_ready");
  assert.equal(summarize([row("F02", "found")], checks, [hit("medium")]).verdict, "ready_with_questions");
});

test("5 блокирующих: сначала «не описано», потом «частично»", () => {
  const s = summarize([row("G02", "partial"), row("G18", "partial"), row("F02", "not_found"), row("F03", "not_found")], checks);
  assert.deepEqual(s.blocking, ["F02", "F03", "G02", "G18"]);
});

test("5 блокирующих: только critical не о проекте, порядок плана, не больше 5", () => {
  const ids = ["G02", "G18", "G03", "F02", "F03", "G04", "F04"];
  const s = summarize([row("G16", "not_found"), ...ids.map((id) => row(id, "not_found"))], checks);
  assert.deepEqual(s.blocking, ids.slice(0, 5));
  assert.match(s.nextStep, /5 блокирующих вопросов/);
});
