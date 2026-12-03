// Запуск: npm test. Три метрики отчёта (lib/metrics.ts), без ИИ.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reportMetrics, metricsLines } from "./metrics.ts";

const part = (state: string, recheck?: object | null) => ({ part: "x", state, itemId: null, quote: null, exists: false, relevant: false, sufficient: false, note: null, why: "", ...(recheck !== undefined ? { recheck } : {}) }) as never;

test("Метрики: пункты, части и «Описано» считаются отдельно", () => {
  const m = reportMetrics([{ parts: [part("found"), part("not_found"), part("not_checked")] }, null, { parts: [part("partial")] }], 10, ["a", "b", "c", "d"]);
  assert.deepEqual([m.items, m.itemsCited, m.parts, m.partsAnswered, m.described, m.describedRechecked], [10, 6, 4, 3, 1, 0]);
  assert.match(metricsLines(m)[2], /перепроверка выключена/);
});

test("Метрики: снятое перепроверкой «Описано» считается как описанное, но снятое", () => {
  const m = reportMetrics([{ parts: [part("found", { relevant: true, sufficient: true, note: null }), part("ambiguous", { relevant: false, sufficient: false, note: null }), part("ambiguous")] }], 3, []);
  assert.deepEqual([m.described, m.describedRechecked, m.describedConfirmed, m.rejectedByRecheck], [2, 2, 1, 1]);
});

test("Метрики: упавшая перепроверка (null) — не «снято», а отдельный счёт", () => {
  const m = reportMetrics([{ parts: [part("not_checked", null), part("not_checked", null), part("found", { relevant: true, sufficient: true, note: null })] }], 3, []);
  assert.deepEqual([m.described, m.describedRechecked, m.describedConfirmed, m.rejectedByRecheck, m.recheckFailed], [3, 1, 1, 0, 2]);
  assert.match(metricsLines(m)[2], /не ответила 2/);
});
