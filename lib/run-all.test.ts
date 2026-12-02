// Запуск: npm test. ИИ не вызывается: ответы подставные.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import { planChecks, type Pack, type Check } from "./applicability.ts";
import { runAll } from "./run-all.ts";
import type { CallModel } from "./check-ai.ts";

const g = JSON.parse(readFileSync("packs/general.json", "utf8")) as Pack;
const f = JSON.parse(readFileSync("packs/fintech.json", "utf8")) as Pack;
const checks: Check[] = [...g.checks, ...f.checks];
const A = parseTz(readFileSync("tests/TZ-test-p2p.md", "utf8"));
const plan = planChecks(A, "fintech", g, f);
const NONE = { part: "", found: false, itemId: null, quote: null, relevant: false, sufficient: false, note: null };

// Отвечает «ничего не найдено» на любую проверку, считает одновременные вызовы.
function fakeNone(tokens = 1000) {
  let active = 0, peak = 0, calls = 0;
  const call: CallModel = async () => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise((ok) => setTimeout(ok, 5));
    active -= 1;
    return { content: JSON.stringify({ parts: Array(10).fill(NONE), suspiciousText: [] }), inTok: tokens, outTok: 0, model: "fake" };
  };
  return { call, stats: () => ({ peak, calls }) };
}

test("Все применимые проверки: строка на каждую проверку плана, порядок плана, не больше 4 вызовов сразу", async () => {
  const fk = fakeNone();
  const { rows } = await runAll(plan, checks, A, { call: fk.call, model: "gpt-4.1" });
  assert.deepEqual(rows.map((r) => r.checkId), plan.map((p) => p.checkId));
  assert.equal(fk.stats().calls, plan.filter((p) => p.applicable).length);
  assert.ok(fk.stats().peak <= 4 && fk.stats().peak > 1, `peak ${fk.stats().peak}`);
  plan.forEach((p, i) => assert.equal(rows[i].state, p.applicable ? "not_found" : "not_applicable", p.checkId));
});

test("Каждая неописанная проверка даёт вопрос с адресатом из пакета", async () => {
  const { rows } = await runAll(plan, checks, A, { call: fakeNone().call, model: "gpt-4.1" });
  for (const r of rows.filter((x) => x.state === "not_found")) {
    assert.ok(r.question, r.checkId);
    assert.equal(r.question!.to, checks.find((c) => c.id === r.checkId)!.to);
  }
});

test("Потолок цены: после превышения новые проверки не запускаются", async () => {
  const fk = fakeNone(100_000); // 100k токенов × $2/1M = $0.2 за вызов
  const { rows, stoppedByBudget } = await runAll(plan, checks, A, { call: fk.call, model: "gpt-4.1", maxUsd: 0.5, concurrency: 1 });
  assert.equal(stoppedByBudget, true);
  assert.equal(fk.stats().calls, 3);
  assert.ok(rows.some((r) => r.state === "skipped_budget"));
});

test("Сбой одной проверки не роняет остальные", async () => {
  let n = 0;
  const base = fakeNone().call;
  const call: CallModel = async (b) => { if (n++ < 2) throw new Error("сеть"); return base(b); };
  const { rows } = await runAll(plan, checks, A, { call, model: "gpt-4.1", concurrency: 1 });
  const ran = rows.filter((r) => r.state !== "not_applicable");
  assert.equal(ran[0].state, "not_checked");
  assert.ok(ran.slice(1).every((r) => r.state === "not_found"));
});
