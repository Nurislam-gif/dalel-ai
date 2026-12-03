// Общие типы и подписи экранов (PLAN §6, макет v2). Данные приходят из /api/check как JSON.
import type { TextHit } from "@/lib/text-rules.ts";
import type { Item } from "@/lib/parse.ts";
import type { PlannedCheck } from "@/lib/applicability.ts";
import type { Decision } from "@/lib/decisions.ts";
import type { AnswerResult } from "@/lib/answer.ts";
import type { Metrics } from "@/lib/metrics.ts";
import { hitKey } from "../../lib/cards.ts"; // относительный путь: файл читают и тесты node

export type AiPart = { part: string; state: string; itemId: string | null; quote: string | null; why: string };
export type AiResult = {
  checkId: string; title: string; state: string; reason?: string; severity?: string; to?: string;
  parts?: AiPart[]; costUsd?: number; cached?: boolean; ms?: number; error?: string | null;
  question?: { to: string; text: string; why: string }; project?: boolean;
};
export type Summary = {
  counters: { critical: number; needAnswer: number; clean: number; notChecked: number; notApplicable: number; project: number };
  verdict: string; verdictWhy: string; nextStep: string; blocking: string[];
};
export type Combo = { id: string; title: string; severity: string; to: string; itemIds: string[]; checkIds: string[]; text: string; why: string };
export type Contra = { id: string; param: string; conflict: boolean; evidence: string; error: string | null; a: { itemId: string; amount: { raw: string } }; b: { itemId: string; amount: { raw: string } } };
export type Card = {
  key: string; kind: "check" | "risk" | "text" | "own"; title: string; severity: "critical" | "high" | "medium"; to: string;
  question: string; missing: string[]; lead?: string; itemIds: string[]; quotes: { itemId: string; quote: string }[];
  why: string; source: string; state?: string; textNotes: string[]; hitKeys: string[]; merged: string[]; parts?: AiPart[];
  blocking: boolean; project: boolean; decision?: Decision; edited?: boolean; answer?: StoredAnswer;
};
// Ответ адресата, как он хранится в браузере: результат проверки + сам текст ответа.
export type StoredAnswer = AnswerResult & { answer: string };
export type Run = {
  results: AiResult[]; model: string; costUsd: number; stopped: boolean; maxUsd: number; summary: Summary | null;
  combos: Combo[]; contradictions: Contra[]; uncovered: string[]; cards: Card[]; hits: TextHit[]; ms: number;
  metrics?: Metrics | null; // три метрики (lib/metrics.ts); в старом демо их нет
};
export type CodeView = { items: Item[]; hits: TextHit[]; suspicious: string[]; plan: PlannedCheck[] };

export const SEV: Record<Card["severity"], string> = { critical: "критично", high: "важно", medium: "мелочь" };
export const PART: Record<string, string> = {
  found: "Описано", partial: "Описано частично", not_found: "Не описано", ambiguous: "Неоднозначно",
  not_checked: "Не проверено", conflict: "Противоречие", not_applicable: "Не применимо", skipped_budget: "Не запущено: потолок цены",
};
export const VERDICT: Record<string, string> = { not_ready: "Не готово к согласованию", ready_with_questions: "Готово с вопросами", ready: "Готово" };

// Тип находки = цвет полоски (PLAN §6, 19.11). Подозрительный текст — отдельный баннер и полоска у пункта.
export type FType = "contra" | "gap" | "vague" | "susp" | "own";
const VAGUE_RULES = new Set(["V-vague", "V-optional", "V-number", "V-singular"]);
export function cardType(c: Card): { type: FType; label: string } {
  if (c.kind === "own") return { type: "own", label: "Свой вопрос" };
  if (c.state === "conflict") return { type: "contra", label: "Противоречие" };
  if (c.kind === "risk") return { type: "gap", label: "Риск: сочетание" };
  if (c.kind === "text") {
    const rules = c.hitKeys.map((k) => k.split("@")[0]);
    if (rules.length && rules.every((r) => VAGUE_RULES.has(r))) return { type: "vague", label: "Размыто" };
    return { type: "gap", label: rules.includes("V-tbd") ? "Пусто" : "Не описано" };
  }
  if (c.state === "ambiguous") return { type: "vague", label: "Неоднозначно" };
  // ИИ не ответил или цитата не подтвердилась: это не «не описано», вопрос задаётся по шаблону (PLAN §5).
  if (c.state === "not_checked") return { type: "gap", label: "Не проверено" };
  return { type: "gap", label: c.state === "partial" ? "Описано частично" : "Не описано" };
}
const noAnswer = (c: Card) => (c.parts?.length ?? 0) > 0 && c.parts!.every((p) => p.why.startsWith("ИИ не ответил"));
// Есть цитата ИИ, которую код нашёл в тексте ТЗ (неподтверждённая цитата переводит часть в not_checked).
export const hasVerifiedQuote = (c: Card) => (c.parts ?? []).some((p) => p.quote && p.state !== "not_checked");
// «Цитата проверена кодом» — только когда цитата есть. «Не описано» без цитаты так и подписываем (30.11, K8).
export const sourceLabel = (c: Card) => c.source !== "вывод ИИ" ? c.source
  : c.state === "not_checked" ? (noAnswer(c) ? "ИИ не ответил · вопрос по шаблону" : "не проверено · вопрос по шаблону")
  : hasVerifiedQuote(c) ? "вывод ИИ · цитата проверена кодом"
  : "вывод ИИ · в тексте не найдено";
export const isAi = (c: Card) => c.source === "вывод ИИ";

// Склонение: plural(34, "пункт", "пункта", "пунктов") → «пункта».
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
export const usd = (v: number) => `$${v.toFixed(v < 0.1 ? 4 : 2).replace(".", ",")}`;
export const sec = (ms: number) => (ms < 1000 ? `${Math.round(ms)} мс` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0).replace(".", ",")} с`);
export const anchorId = (itemId: string) => `tz-${itemId.replace(/[^\p{L}\p{N}]+/gu, "-")}`;
// Цитата без служебной метки «[1.3] » в начале строк (ИИ иногда копирует номер пункта в цитату).
export const cleanQuote = (q: string) => q.replace(/^\s*\[[^\]]{1,20}\]\s*/gm, "");
// Внутренние коды проверок (F02, G16) на экран не выводим: заменяем названием.
export const humanize = (s: string, titleOf: (id: string) => string) => s.replace(/\b[FG]\d{2}\b/g, (id) => `«${titleOf(id)}»`);
export const hitsOf = (hits: TextHit[], keys: string[]) => hits.filter((h) => keys.includes(hitKey(h)));
