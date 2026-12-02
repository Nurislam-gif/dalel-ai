// Находка и вопрос из результата проверки (PLAN §3 п.10). Скелет вопроса собирает код, без ИИ:
// «[пункт] что не так. вопрос из пакета». Важность, адресат и последствие — из пакета, не от ИИ.
import type { Check } from "./applicability.ts";
import type { CheckResult } from "./check-ai.ts";

export type Finding = {
  id: string; checkId: string; checkVersion: number; source: "ai" | "code";
  state: "partial" | "not_found" | "ambiguous" | "not_checked";
  severity: Check["severity"];
  itemIds: string[]; quotes: { itemId: string; quote: string }[];
  missing: string[]; // части, которых нет или которые описаны без механизма
  unclear: string[]; // части «неоднозначно» / «не проверено»
  consequence: string;
};
export type Question = {
  id: string; findingIds: string[]; to: string;
  kind: "complete" | "ask" | "find_out";
  text: string; why: string;
  lead?: string; // «В ТЗ не описано» / «описано не полностью» / «не удалось проверить» — подпись к списку «не хватает»
  expectedAnswerElements: string[];
  state: "open";
};

const LEAD: Record<Question["kind"], string> = {
  ask: "В ТЗ не описано",
  complete: "В ТЗ описано не полностью",
  find_out: "По ТЗ не удалось проверить",
};

// found и not_applicable находок не дают. Critical без found даёт вопрос всегда (PROMPTS §8 п.1).
export function toFinding(check: Check, r: CheckResult): { finding: Finding; question: Question } | null {
  if (r.state === "found" || r.state === "not_applicable" || r.state === "conflict") return null;
  const missing = r.parts.filter((p) => p.state === "not_found" || p.state === "partial").map((p) => p.part);
  const unclear = r.parts.filter((p) => p.state === "ambiguous" || p.state === "not_checked").map((p) => p.part);
  // Цитату, которую код сам отверг как «не про эту часть» (ответ ИИ или перепроверка), на карточку не берём:
  // иначе «Не описано» стоит рядом с чужим пунктом (CTS 23.11: G11 «операций в секунду» ← пароль §0-169).
  // Пустое поле («Согласующие: —») остаётся: оно и есть доказательство «не описано».
  const rejected = (p: CheckResult["parts"][number]) => (p.state === "not_found" && !p.relevant) || p.recheck?.relevant === false;
  const quoted = r.parts.filter((p) => p.quote && p.itemId && p.exists && !rejected(p));
  const itemIds = [...new Set(quoted.map((p) => p.itemId!))];
  const finding: Finding = {
    id: `${check.id}-${r.v}`, checkId: check.id, checkVersion: r.v, source: "ai",
    state: r.state, severity: check.severity, itemIds,
    quotes: quoted.map((p) => ({ itemId: p.itemId!, quote: p.quote! })),
    missing, unclear, consequence: check.why,
  };
  // «описано не полностью» — только если хоть одна часть засчитана целиком или частично; иначе «не описано».
  const someDescribed = r.parts.some((p) => p.state === "found" || p.state === "partial");
  const kind: Question["kind"] = r.state === "not_checked" ? "find_out" : someDescribed ? "complete" : "ask";
  const where = itemIds.length ? `[${itemIds.join(", ")}] ` : "";
  const what = [...missing, ...unclear];
  // Вопрос первым; чего не хватает — отдельным списком (expectedAnswerElements), на экране мелко под вопросом.
  // Часть уже описана — вопрос только о недостающем, а не весь шаблон: иначе «В ТЗ не сказано, что не входит» рядом с
  // засчитанной частью «что не входит» (M20, W21/W22 24.11). Тема видна в заголовке карточки.
  // Сужаем, только если описана хотя бы половина частей: при 4 недостающих из 5 исходный вопрос точнее.
  const narrowed = kind === "complete" && what.length > 0 && what.length * 2 <= r.parts.length;
  const text = `${where}${narrowed ? `Уточните: ${what.join("; ")}.` : check.question}`;
  const question: Question = {
    id: `Q-${check.id}`, findingIds: [finding.id], to: check.to, kind, text, lead: LEAD[kind],
    why: check.why, expectedAnswerElements: what.length ? what : check.expectedAnswerElements, state: "open",
  };
  return { finding, question };
}
