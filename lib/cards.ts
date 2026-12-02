// Карточки отчёта (PLAN §3 п.9–10, §6 экран 2–3). Только код.
// Слияние: риск из сочетания поглощает свои проверки; находки кода по тексту прикрепляются к карточке того же пункта;
// оставшиеся находки кода сами становятся вопросами. Сверху 5 блокирующих, остальное по адресатам.
import type { Item } from "./parse.ts";
import type { RunAllRow } from "./run-all.ts";
import type { TextHit } from "./text-rules.ts";
import type { Combo } from "./report.ts";
import type { Summary } from "./summary.ts";
import type { PartResult } from "./check-ai.ts";

export type Card = {
  key: string; kind: "check" | "risk" | "text" | "own"; // own — свой вопрос аналитика
  title: string; severity: "critical" | "high" | "medium"; to: string;
  question: string;      // сам вопрос, первым
  missing: string[];     // чего не хватает (части проверки)
  lead?: string;         // подпись к списку: «В ТЗ не описано» / «описано не полностью»
  itemIds: string[];
  quotes: { itemId: string; quote: string }[];
  why: string;
  source: "код" | "вывод ИИ" | "аналитик";
  state?: string;        // статус проверки
  textNotes: string[];   // находки кода по тем же пунктам, слитые в карточку
  hitKeys: string[];     // эти же находки как hitKey(): убрал карточку — убрал и их
  merged: string[];      // id проверок, слитых в эту карточку
  parts?: PartResult[];  // «как проверял»
  blocking: boolean; project: boolean;
};

const SEV_RANK = { critical: 0, high: 1, medium: 2 } as const;

export function hitQuestion(h: TextHit): string {
  switch (h.kind) {
    case "vague": return /и\s*т\.?\s*[дп]/i.test(h.match) ? `Перечисление оканчивается «${h.match}». Какой полный список?` : `«${h.match}» — размыто, проверить нельзя. Какое число и единица?`;
    case "unmeasurable": return `Требование без числа. Какое значение и в каких единицах?`;
    case "optional": return `«${h.match}» — это обязательное требование или нет?`;
    case "empty": return `Пункт пустой («${h.match}»). Что должно быть здесь?`;
    case "not_singular": return `В одном требовании несколько действий (${h.match}). Разделить на отдельные требования, чтобы проверять каждое?`;
    default: return h.question ?? h.reason;
  }
}
// Если по пункту нет карточки, ищем карточку по теме: основы слов раздела и пункта против названия проверки.
const COMMON = new Set(["перев", "опера", "клиен", "систе", "банка", "банк", "долже", "должн", "требо", "общие", "сведе", "основ", "сцена", "прило", "мобил"]);
const stems = (t: string) => new Set((t.toLowerCase().replace(/ё/g, "е").match(/\p{L}{5,}/gu) ?? []).map((w) => w.slice(0, 5)).filter((w) => !COMMON.has(w)));
function sameTopic(item: Item, title: string): boolean {
  const a = stems(`${item.section} ${item.text}`), b = stems(title);
  return [...b].some((w) => a.has(w));
}
// Одна цитата на пункт, если одна входит в другую (несколько частей проверки цитируют один пункт).
const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
export function dedupeQuotes(qs: { itemId: string; quote: string }[]): { itemId: string; quote: string }[] {
  const out: { itemId: string; quote: string }[] = [];
  for (const q of qs) {
    const n = norm(q.quote);
    const same = out.findIndex((x) => x.itemId === q.itemId && (norm(x.quote).includes(n) || n.includes(norm(x.quote))));
    if (same < 0) out.push(q);
    else if (n.length > norm(out[same].quote).length) out[same] = q;
  }
  return out;
}
export const hitKey = (h: TextHit) => `${h.ruleId}@${h.itemId}`;
const hitNote = (h: TextHit) => `«${h.match}» в ${h.itemId}: ${h.reason}`;

export function buildCards(
  rows: RunAllRow[], combos: Combo[], hits: TextHit[], items: Item[], summary: Summary | null, projectIds: Set<string>,
): Card[] {
  const text = new Map(items.map((i) => [i.id, i.text]));
  const absorbedBy = new Map<string, string>();
  for (const c of combos) for (const id of c.checkIds) absorbedBy.set(id, c.id);

  const cards: Card[] = [];
  for (const c of combos) {
    cards.push({
      key: c.id, kind: "risk", title: c.title, severity: c.severity, to: c.to, question: c.text.replace(/^\[[^\]]*\]\s*/, ""),
      // Что должно быть в ответе — элементы слитых проверок: по ним цикл ответа решает, закрыт ли риск.
      missing: [...new Set(rows.filter((r) => c.checkIds.includes(r.checkId)).flatMap((r) => r.question?.expectedAnswerElements ?? []))],
      itemIds: c.itemIds, quotes: c.quotes, why: c.why, source: "код", textNotes: [], hitKeys: [], merged: c.checkIds,
      blocking: false, project: false,
    });
  }
  for (const r of rows) {
    if (!r.question || absorbedBy.has(r.checkId)) continue;
    const q = r.question;
    const ids = [...new Set([...(q.text.match(/^\[([^\]]*)\]/)?.[1].split(/,\s*/) ?? []), ...(r.finding?.itemIds ?? [])])];
    const quotes = dedupeQuotes(r.finding?.quotes ?? []);
    for (const id of ids) if (!quotes.some((x) => x.itemId === id) && text.has(id)) quotes.push({ itemId: id, quote: text.get(id)! });
    cards.push({
      key: r.checkId, kind: "check", title: r.title, severity: r.severity, to: q.to,
      question: q.text.replace(/^\[[^\]]*\]\s*/, ""), missing: q.expectedAnswerElements, lead: q.lead,
      itemIds: ids, quotes, why: q.why, source: "вывод ИИ", state: r.state, textNotes: [], hitKeys: [], merged: [],
      parts: r.result?.parts, blocking: false, project: projectIds.has(r.checkId),
    });
  }
  // Находки кода: к карточке с тем же пунктом (сначала риск, потом самая важная проверка), иначе своя карточка.
  const byItem = new Map<string, TextHit[]>();
  for (const h of hits) byItem.set(h.itemId, [...(byItem.get(h.itemId) ?? []), h]);
  const ordered = [...cards].sort((a, b) => (a.kind === "risk" ? -1 : 0) - (b.kind === "risk" ? -1 : 0) || SEV_RANK[a.severity] - SEV_RANK[b.severity]);
  for (const [itemId, hs] of byItem) {
    const item = items.find((i) => i.id === itemId);
    // По теме сливаем только «пусто / размыто / нет числа / необязательно»: у правил-вопросов свой адресат и вопрос.
    const byTopic = hs.every((h) => ["vague", "unmeasurable", "empty", "optional"].includes(h.kind)) && item
      ? ordered.find((c) => !c.project && c.kind === "check" && sameTopic(item, c.title)) : undefined;
    const host = ordered.find((c) => !c.project && c.itemIds.includes(itemId)) ?? byTopic;
    if (host) {
      host.textNotes.push(...hs.map(hitNote));
      host.hitKeys.push(...hs.map(hitKey));
      if (!host.itemIds.includes(itemId)) { host.itemIds.push(itemId); host.quotes.push({ itemId, quote: text.get(itemId) ?? "" }); }
      if (hs.some((h) => h.severity === "critical") && host.severity !== "critical") host.severity = "critical";
      continue;
    }
    const top = [...hs].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity])[0];
    cards.push({
      key: `T-${itemId}`, kind: "text", title: `Текст пункта ${itemId}`, severity: top.severity, to: top.to ?? "Автор ТЗ",
      question: hs.length > 1 ? hs.map(hitQuestion).filter((v, i, a) => a.indexOf(v) === i).join(" ") : hitQuestion(top),
      missing: [], itemIds: [itemId], quotes: [{ itemId, quote: text.get(itemId) ?? "" }],
      why: hs.map((h) => h.reason).filter((v, i, a) => a.indexOf(v) === i).join("; "), source: "код", textNotes: [], hitKeys: hs.map(hitKey), merged: [],
      blocking: false, project: false,
    });
  }
  // 5 блокирующих: проверки из итога; поглощённая проверка заменяется своим риском.
  markBlocking(cards, summary?.blocking ?? [], combos);
  return sortCards(cards);
}

// Блокирующие из итога; поглощённая сочетанием проверка заменяется своим риском. Нужно и после решений аналитика.
export function markBlocking(cards: Card[], blocking: string[], combos: Pick<Combo, "id" | "checkIds">[]): void {
  const absorbedBy = new Map<string, string>();
  for (const c of combos) for (const id of c.checkIds) absorbedBy.set(id, c.id);
  const keys = new Set(blocking.map((id) => absorbedBy.get(id) ?? id));
  for (const c of cards) c.blocking = keys.has(c.key);
}
const rank = (c: Card) => [c.blocking ? 0 : 1, c.project ? 1 : 0, SEV_RANK[c.severity], c.kind === "risk" ? 0 : c.kind === "check" ? 1 : c.kind === "text" ? 2 : 3];
export function sortCards<T extends Card>(cards: T[]): T[] {
  return cards.sort((a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; });
}
