// Все применимые проверки через ИИ (PLAN §8): по 4 параллельно, порядок результатов = порядок плана.
// Потолок цены: если потрачено больше maxUsd, новые вызовы не запускаются, проверка = «не запущено».
import type { Item } from "./parse.ts";
import type { Check, PlannedCheck } from "./applicability.ts";
import { runCheck, type CallModel, type Cache, type CheckResult } from "./check-ai.ts";
import { toFinding, type Finding, type Question } from "./findings.ts";

export type RunAllRow = {
  checkId: string; title: string; severity: Check["severity"]; to: string;
  state: CheckResult["state"] | "not_applicable" | "skipped_budget";
  reason?: string; result?: CheckResult; finding?: Finding; question?: Question;
};

export async function runAll(
  plan: PlannedCheck[], checks: Check[], items: Item[],
  opts: { call: CallModel; model: string; cache?: Cache; recheck?: boolean; concurrency?: number; maxUsd?: number },
): Promise<{ rows: RunAllRow[]; costUsd: number; stoppedByBudget: boolean }> {
  const byId = new Map(checks.map((c) => [c.id, c]));
  const rows: RunAllRow[] = plan.map((p) => {
    const c = byId.get(p.checkId)!;
    return { checkId: c.id, title: c.title, severity: c.severity, to: c.to, state: "not_applicable", reason: p.reason };
  });
  const todo = plan.map((p, i) => ({ p, i })).filter(({ p }) => p.applicable);
  let cost = 0, stopped = false, next = 0;
  const maxUsd = opts.maxUsd ?? Infinity;
  const worker = async () => {
    while (next < todo.length) {
      const { p, i } = todo[next++];
      const c = byId.get(p.checkId)!;
      if (cost > maxUsd) {
        stopped = true;
        rows[i] = { ...rows[i], state: "skipped_budget", reason: `не запущено: потрачено больше $${maxUsd}` };
        continue;
      }
      const r = await runCheck(c, items, opts);
      cost += r.costUsd;
      const fq = toFinding(c, r);
      rows[i] = { ...rows[i], state: r.state, reason: undefined, result: r, ...(fq ?? {}) };
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return { rows, costUsd: cost, stoppedByBudget: stopped };
}
