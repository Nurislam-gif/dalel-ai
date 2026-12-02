// Доказательства (PLAN §3 п.6). Решает код: есть ли цитата в ТЗ дословно и не обрезает ли она «не / если / кроме / только / около».
import type { Item } from "./parse.ts";

export function norm(s: string): string {
  return s
    .replace(/[«»“”„"]/g, '"')
    .replace(/[‘’`]/g, "'")
    .replace(/[—–‑−]/g, "-")
    .replace(/ё/g, "е").replace(/Ё/g, "Е")
    .replace(/\s+/g, " ")
    .trim();
}

const GUARD = ["не", "если", "кроме", "только", "около"];

export type QuoteCheck = {
  exists: boolean;
  itemId: string | null; // пункт, где цитата нашлась на самом деле
  truncated: string | null; // слово, которое цитата отрезала
};

// Цитата с «…» проверяется по кускам, по порядку.
function findIn(text: string, quote: string): { start: number; end: number } | null {
  const pieces = quote.split(/\s*(?:\.\.\.|…)\s*/).map((p) => p.trim()).filter(Boolean);
  if (!pieces.length) return null;
  let from = 0, start = -1, end = -1;
  for (const p of pieces) {
    const i = text.indexOf(p, from);
    if (i < 0) return null;
    if (start < 0) start = i;
    end = i + p.length;
    from = end;
  }
  return { start, end };
}

// ИИ иногда копирует номер пункта в цитату («[1.3] Согласующие: —») или склеивает несколько пунктов
// через «[4.1.1] … [4.1.2] …». Режем по таким меткам: каждый кусок должен найтись в ТЗ дословно.
const ID_MARK = /\[[^\]\n]{1,20}\]\s*/g;
export function checkQuote(quote: string | null, itemId: string | null, items: Item[]): QuoteCheck {
  if (!quote || !quote.trim()) return { exists: false, itemId: null, truncated: null };
  const marks = [...quote.matchAll(ID_MARK)].map((m) => m[0].slice(1).replace(/\]\s*$/, "").trim());
  const pieces = quote.split(ID_MARK).map((p) => p.trim()).filter(Boolean);
  if (marks.length === 0 || pieces.length === 0) {
    const whole = checkOne(quote, itemId, items);
    const lines = quote.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    if (whole.exists || lines.length < 2) return whole;
    // Цитата из соседних пунктов без меток: каждая строка должна найтись в ТЗ дословно.
    const res = lines.map((l, i) => checkOne(l, i === 0 ? itemId : null, items));
    if (res.some((r) => !r.exists)) return whole;
    return { exists: true, itemId: res[0].itemId, truncated: res.find((r) => r.truncated)?.truncated ?? null };
  }
  const first = pieces.length === marks.length ? marks[0] : itemId;
  const res = pieces.map((p, i) => checkOne(p, pieces.length === marks.length ? marks[i] : i === 0 ? itemId : marks[i - 1], items));
  if (res.some((r) => !r.exists)) return { exists: false, itemId: null, truncated: null };
  const own = res.find((r) => r.itemId === first) ?? res[0];
  return { exists: true, itemId: own.itemId, truncated: res.find((r) => r.truncated)?.truncated ?? null };
}

function checkOne(quote: string, itemId: string | null, items: Item[]): QuoteCheck {
  const q = norm(quote).replace(/^"|"$/g, "").trim();
  const order = [...items.filter((i) => i.id === itemId), ...items.filter((i) => i.id !== itemId)];
  for (const it of order) {
    const t = norm(it.text);
    const pos = findIn(t, q);
    if (!pos) continue;
    const before = t.slice(0, pos.start).toLowerCase().match(/([\p{L}]+)[\s,]*$/u)?.[1] ?? null;
    const after = t.slice(pos.end).toLowerCase().match(/^[\s,;:-]*([\p{L}]+)/u)?.[1] ?? null;
    let truncated: string | null = null;
    if (before && GUARD.includes(before)) truncated = before;
    else if (after && ["кроме", "если", "только", "около"].includes(after)) truncated = after;
    return { exists: true, itemId: it.id, truncated };
  }
  return { exists: false, itemId: null, truncated: null };
}
