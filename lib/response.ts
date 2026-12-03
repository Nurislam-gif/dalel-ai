// Ответ /api/check в одном месте: его отдаёт сервер и его же сохраняет демо (scripts/save-demo.ts), чтобы пример на странице
// был тем же самым прогоном, а не отдельной копией формата.
import type { Check } from "./applicability.ts";
import type { Analysis } from "./pipeline.ts";

export function checkResponse(a: Analysis, checks: Check[], model: string, maxUsd: number, full: boolean) {
  const results = a.rows.map((r) => ({
    checkId: r.checkId, title: r.title, severity: r.severity, to: r.to, state: r.state, reason: r.reason,
    parts: r.result?.parts, costUsd: r.result?.costUsd, cached: r.result?.cached, ms: r.result?.ms, error: r.result?.error,
    question: r.question, project: !!checks.find((c) => c.id === r.checkId)?.projectQuestion,
  }));
  return {
    model, costUsd: a.costUsd, stoppedByBudget: a.stoppedByBudget, maxUsd, results,
    summary: full ? a.summary : null, cards: a.cards, hits: a.hits, combos: a.combos, contradictions: a.contradictions, uncovered: full ? a.uncovered : [],
    metrics: full ? a.metrics : null,
  };
}
export type CheckResponse = ReturnType<typeof checkResponse>;
