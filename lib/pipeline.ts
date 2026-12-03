// Весь поток агента одним вызовом (PLAN §3): разбор → правила → применимость → проверки ИИ → противоречия →
// сочетания → итог. Общий для страницы (app/api/check) и скрипта (scripts/run-all.ts).
import { parseTz, type Item } from "./parse.ts";
import { runTextRules, type TextHit } from "./text-rules.ts";
import { planChecks, type Check, type Domain, type Pack } from "./applicability.ts";
import { runAll, type RunAllRow } from "./run-all.ts";
import type { CallModel, Cache } from "./check-ai.ts";
import { findCandidates, confirmCandidates, type Confirmed } from "./contradictions.ts";
import { findCombos, applyConflicts, uncoveredItems, type Combo } from "./report.ts";
import { summarize, type Summary } from "./summary.ts";
import { buildCards, type Card } from "./cards.ts";
import { reportMetrics, type Metrics } from "./metrics.ts";

export type Packs = { general: Pack; fintech: Pack; vagueWords: unknown; textRules: unknown };
export type Analysis = {
  items: Item[]; hits: TextHit[]; suspicious: string[]; rows: RunAllRow[];
  contradictions: Confirmed[]; combos: Combo[]; uncovered: string[]; summary: Summary; cards: Card[];
  costUsd: number; stoppedByBudget: boolean; metrics: Metrics;
};

export async function analyze(
  text: string, domain: Domain, packs: Packs,
  opts: { call: CallModel; model: string; cache?: Cache; recheck?: boolean; maxUsd?: number; checkIds?: string[] },
): Promise<Analysis> {
  const items = parseTz(text);
  const { hits, suspicious } = runTextRules(items, packs.vagueWords as never, packs.textRules as never);
  const full = planChecks(items, domain, packs.general, packs.fintech);
  const plan = opts.checkIds?.length ? full.filter((p) => opts.checkIds!.includes(p.checkId)) : full;
  const checks: Check[] = [...packs.general.checks, ...packs.fintech.checks];
  const run = await runAll(plan, checks, items, opts);
  // Противоречия: только при полном прогоне и если бюджет не кончился.
  const contradictions = opts.checkIds?.length || run.stoppedByBudget ? [] : await confirmCandidates(findCandidates(items), items, opts);
  const rows = applyConflicts(run.rows, contradictions, items);
  const combos = opts.checkIds?.length ? [] : findCombos(rows, items);
  const uncovered = uncoveredItems(items, rows, hits, combos, contradictions, suspicious);
  const costUsd = run.costUsd + contradictions.reduce((s, c) => s + c.costUsd, 0);
  const summary = summarize(rows, checks, hits, combos);
  const projectIds = new Set(checks.filter((c) => c.projectQuestion).map((c) => c.id));
  const cards = buildCards(rows, combos, hits, items, opts.checkIds?.length ? null : summary, projectIds);
  const metrics = reportMetrics(rows.map((r) => r.result), items.length, uncovered);
  return { items, hits, suspicious, rows, contradictions, combos, uncovered, summary, cards, costUsd, stoppedByBudget: run.stoppedByBudget, metrics };
}
