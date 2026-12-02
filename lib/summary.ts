// Итог (PLAN §3 п.11, §6 «Счётчики» и «Вердикт»). Только код, без ИИ.
// Каждая проверка ровно в одном счётчике. Вопросы о проекте (projectQuestion) не входят в «Критично» и «Требуют ответа»
// и на вердикт не влияют.
import type { Check } from "./applicability.ts";
import type { RunAllRow } from "./run-all.ts";
import type { TextHit } from "./text-rules.ts";
import type { Combo } from "./report.ts";

export type Counters = {
  critical: number; needAnswer: number; clean: number; notChecked: number; notApplicable: number; project: number;
};
export type Verdict = "not_ready" | "ready_with_questions" | "ready";
export const VERDICT: Record<Verdict, string> = {
  not_ready: "Не готово к согласованию",
  ready_with_questions: "Готово с вопросами",
  ready: "Готово",
};
export type Summary = {
  counters: Counters; verdict: Verdict; verdictWhy: string; nextStep: string;
  blocking: string[]; // checkId, у которых вопрос в «5 блокирующих» (порядок плана)
  projectIds: string[];
};

const OPEN = new Set(["partial", "not_found", "ambiguous", "conflict"]);

export function summarize(rows: RunAllRow[], checks: Check[], textHits: TextHit[] = [], combos: Combo[] = []): Summary {
  const byId = new Map(checks.map((c) => [c.id, c]));
  const c: Counters = { critical: 0, needAnswer: 0, clean: 0, notChecked: 0, notApplicable: 0, project: 0 };
  const projectIds: string[] = [];
  let criticalNotChecked = 0;
  for (const r of rows) {
    const check = byId.get(r.checkId);
    if (r.state === "not_applicable") c.notApplicable++;
    else if (r.state === "not_checked" || r.state === "skipped_budget") {
      c.notChecked++;
      if (r.severity === "critical") criticalNotChecked++;
    } else if (r.state === "found") c.clean++;
    else if (OPEN.has(r.state)) {
      if (check?.projectQuestion) { c.project++; projectIds.push(r.checkId); }
      else if (r.severity === "critical") c.critical++;
      else c.needAnswer++;
    }
  }
  // Риски из сочетаний — находки, не проверки: в счётчики проверок не входят, на вердикт влияют.
  const criticalText = textHits.filter((h) => h.severity === "critical").length + combos.filter((x) => x.severity === "critical").length;
  const otherText = textHits.length + combos.length - criticalText;
  // Сначала то, чего в ТЗ нет совсем, затем частично описанное; внутри — порядок плана.
  const crit = rows.filter((r) => r.question && r.severity === "critical" && !byId.get(r.checkId)?.projectQuestion);
  const blocking = [...crit.filter((r) => r.state === "not_found"), ...crit.filter((r) => r.state !== "not_found")]
    .slice(0, 5).map((r) => r.checkId);

  let verdict: Verdict, verdictWhy: string;
  if (c.critical + criticalText + criticalNotChecked > 0) {
    verdict = "not_ready";
    const why = [
      c.critical && `критичных проверок без ответа: ${c.critical}`,
      criticalText && `критичных замечаний к тексту и рисков: ${criticalText}`,
      criticalNotChecked && `критичных проверок не проверено: ${criticalNotChecked}`,
    ].filter(Boolean);
    verdictWhy = why.join("; ");
  } else if (c.needAnswer + otherText > 0) {
    verdict = "ready_with_questions";
    verdictWhy = `открытых вопросов: ${c.needAnswer + otherText}`;
  } else {
    verdict = "ready";
    verdictWhy = "все применимые проверки описаны";
  }
  const nextStep = verdict === "not_ready"
    ? blocking.length
      ? `ответьте на ${blocking.length} блокирующих вопрос${blocking.length === 1 ? "" : blocking.length < 5 ? "а" : "ов"}`
      : "исправьте критичные замечания к тексту"
    : verdict === "ready_with_questions" ? "ответьте на открытые вопросы или пометьте лишние" : "можно отправлять на согласование";
  return { counters: c, verdict, verdictWhy, nextStep, blocking, projectIds };
}
