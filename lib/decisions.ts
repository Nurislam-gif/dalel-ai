// Разбор находок аналитиком (PLAN §6 экран 2): принять / изменить вопрос / убрать с причиной.
// Только код. Убранная карточка выходит из счётчиков, вердикта и блокирующих: итог пересчитывается тем же summarize.
// Свой вопрос аналитика (PLAN §6 экран 3) — отдельная карточка «аналитик»; в счётчики проверок и вердикт не входит.
// Ответ адресата (цикл ответа): вопрос со статусом «закрыт» выходит из счётчиков и вердикта так же, как убранный, но показывается в «Закрыто ответами».
// Решения живут в браузере (localStorage по хэшу текста ТЗ), на сервер не уходят.
import { summarize, type Summary } from "./summary.ts";
import { markBlocking, sortCards, hitKey, type Card } from "./cards.ts";
import type { Check } from "./applicability.ts";
import type { TextHit } from "./text-rules.ts";
import type { Combo } from "./report.ts";
import type { RunAllRow } from "./run-all.ts";
import type { AnswerResult } from "./answer.ts";

export const REMOVE_REASONS = {
  not_error: "не ошибка",
  duplicate: "дубль",
  not_relevant: "не относится",
  other_doc: "есть в другом документе",
} as const;
export type RemoveReason = keyof typeof REMOVE_REASONS;

// accepted: вопрос верный, уходит адресату. question — текст, исправленный аналитиком (тогда тоже accepted).
export type Decision = { state: "accepted"; question?: string } | { state: "removed"; reason: RemoveReason };
export type Decisions = Record<string, Decision>;
export type DecidedCard = Card & { decision?: Decision; edited: boolean; answer?: AnswerResult };
export type Answers = Record<string, AnswerResult>;

export type OwnQuestion = { id: string; to: string; text: string; itemIds: string[]; severity: Card["severity"]; why?: string };
export const ADDRESSEES = ["Бизнес", "ИТ", "ИБ", "Комплаенс", "Риски", "QA", "Автор ТЗ"];

// Номера пунктов из строки «1.3, 4.2.1»: только существующие, без повторов. Неизвестные возвращаются отдельно.
export function parseItemIds(raw: string, known: string[]): { ids: string[]; unknown: string[] } {
  const all = [...new Set(raw.split(/[\s,;]+/).map((x) => x.replace(/^\[|\]$/g, "").trim()).filter(Boolean))];
  return { ids: all.filter((x) => known.includes(x)), unknown: all.filter((x) => !known.includes(x)) };
}

export function ownCard(q: OwnQuestion, itemText: Map<string, string>): Card {
  return {
    key: q.id, kind: "own", title: "Свой вопрос", severity: q.severity, to: q.to, question: q.text.trim(), missing: [],
    itemIds: q.itemIds, quotes: q.itemIds.filter((id) => itemText.has(id)).map((id) => ({ itemId: id, quote: itemText.get(id)! })),
    why: q.why?.trim() || "вопрос добавил аналитик", source: "аналитик", textNotes: [], hitKeys: [], merged: [],
    blocking: false, project: false,
  };
}

// Строка проверки в том виде, в каком её отдаёт /api/check (summarize читает только эти поля).
export type RowLite = Pick<RunAllRow, "checkId" | "state" | "severity"> & { question?: unknown };

export function applyDecisions(
  input: { rows: RowLite[]; checks: Check[]; hits: TextHit[]; combos: Combo[]; cards: Card[]; full: boolean; own?: Card[] },
  decisions: Decisions,
  answers: Answers = {},
): { summary: Summary | null; cards: DecidedCard[]; removed: DecidedCard[]; answered: DecidedCard[]; removedShare: string } {
  const removedChecks = new Set<string>(), removedCombos = new Set<string>(), removedHits = new Set<string>();
  const closed = (key: string) => decisions[key]?.state !== "removed" && answers[key]?.state === "answered";
  for (const c of input.cards) {
    if (decisions[c.key]?.state !== "removed" && !closed(c.key)) continue;
    if (c.kind === "check") removedChecks.add(c.key);
    if (c.kind === "risk") { removedCombos.add(c.key); c.merged.forEach((id) => removedChecks.add(id)); }
    c.hitKeys.forEach((k) => removedHits.add(k));
  }
  const summary = input.full
    ? summarize(
        input.rows.filter((r) => !removedChecks.has(r.checkId)) as RunAllRow[], input.checks,
        input.hits.filter((h) => !removedHits.has(hitKey(h))), input.combos.filter((c) => !removedCombos.has(c.id)),
      )
    : null;

  const all: DecidedCard[] = [...input.cards, ...(input.own ?? [])].map((c) => {
    const d = decisions[c.key];
    const edited = d?.state === "accepted" && !!d.question?.trim() && d.question.trim() !== c.question;
    return { ...c, decision: d, edited, answer: answers[c.key], question: edited ? (d as { question: string }).question.trim() : c.question };
  });
  const kept = all.filter((c) => c.decision?.state !== "removed" && !closed(c.key));
  if (summary) markBlocking(kept, summary.blocking, input.combos);
  const removed = all.filter((c) => c.decision?.state === "removed").map((c) => ({ ...c, blocking: false }));
  const answered = all.filter((c) => closed(c.key)).map((c) => ({ ...c, blocking: false }));
  return { summary, cards: sortCards(kept), removed, answered, removedShare: `${removed.length} из ${all.length - (input.own?.length ?? 0)}` };
}

// Ключ хранения решений: решения относятся к конкретному тексту ТЗ.
export function decisionsKey(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `dalel:decisions:${(h >>> 0).toString(16)}:${text.length}`;
}
