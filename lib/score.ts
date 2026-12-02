// Сверка прогона с ключом (PLAN §7 ядро «сверка с ключами», §9). Только код, без ИИ.
// «Найдено» = есть находка того же класса на том же пункте (tests/KEY-*.md, раздел «Как считать»).
// Класс ключа → какие находки агента его закрывают: таблица CLASS ниже. Она одна на все ключи, по пункту не подгоняется.
// Это НЕ эталон: ключи A и B составили модели, ключ C/D переведён Claude (см. поле note в файле ключа).
import type { Analysis } from "./pipeline.ts";
import type { Item } from "./parse.ts";

// quote — дословная цитата из ТЗ (ключи контрольного набора, PLAN §9): по ней код сам находит пункт Dalel.
export type KeyEntry = { id: string; item: string; class?: string; severity?: string; note?: string; quote?: string };
// abstain — места, где честный ответ «по тексту не проверить» (ворота 5 §9).
export type ScoreKey = {
  version: number; doc: string; note?: string; target?: number;
  must: KeyEntry[]; optional?: KeyEntry[]; traps?: KeyEntry[]; abstain?: KeyEntry[];
};

// hits — правила кода (на том же пункте); checks — проверки в статусе «не описано / частично / противоречие»;
// atItem — проверка должна сослаться на пункт; anyAtItem — любая незакрытая проверка, сославшаяся на пункт;
// all — нужны все перечисленные проверки; contra — подтверждённое противоречие между пунктами ключа; combos — риски.
// Правила кода, которые утверждают дефект (вопросы-правила R-* дефектом не считаются).
const DEFECT_HITS = ["V-vague", "V-optional", "V-tbd", "V-number", "V-singular"];
type Rule = { hits?: string[]; checks?: string[]; atItem?: boolean; anyAtItem?: boolean; all?: boolean; contra?: boolean; combos?: string[]; conflictAtItem?: boolean; askedAtItem?: boolean };

export const CLASS: Record<string, Rule> = {
  empty_section: { hits: ["V-tbd"], anyAtItem: true },
  vague: { hits: ["V-vague"] },
  unmeasurable: { hits: ["V-vague", "V-number"], checks: ["G03", "G11"] },
  not_singular: { hits: ["V-singular"] },
  modality: { hits: ["V-optional"], checks: ["F11"], atItem: true },
  personal_data: { checks: ["F13"] },
  conflict: { contra: true, checks: ["F04"] },
  // Любое противоречие (не только лимиты): подтверждённое кодом+ИИ или проверка в статусе «противоречие» на этих пунктах.
  conflict_any: { contra: true, conflictAtItem: true },
  missing: { anyAtItem: true },
  // Классы ключа K1 (ИИ): GAP — незакрытая проверка на пункте; UNCLEAR — то же или правило кода «дефект» на пункте.
  gap: { anyAtItem: true },
  unclear: { hits: DEFECT_HITS, anyAtItem: true },
  acceptance: { checks: ["G15"], anyAtItem: true },
  risk_idempotency: { combos: ["R-retry"], checks: ["F02"] },
  missing_aml: { checks: ["F09"] },
  missing_audit_antifraud: { checks: ["F12", "F10"], all: true },
  missing_manual_handling: { checks: ["G12"] },
  missing_outage: { checks: ["F03"] },
  missing_not_found: { checks: ["G05"] },
};
// Ловушки: что считается ложной тревогой.
const TRAP: Record<string, Rule> = {
  not_conflict_range: { contra: true },
  different_params: { contra: true },
  permission_not_optional: { hits: ["V-optional"] },
  // «Это не дефект»: ложная тревога, если код назвал пункт дефектом, нашёл на нём противоречие или проверка поставила «противоречие».
  not_defect: { hits: DEFECT_HITS, contra: true, conflictAtItem: true },
};
// Методика v2 (24.11, M25): «не дефект» ловит и лишний вопрос — карточку ИИ (критично/важно) с незакрытой частью на этом пункте,
// вопрос правила кода (R-*) или риск-сочетание на нём. «Не проверено» и «мелочь» не считаются. v1 оставлен для сравнения.
export const SCORE_METHOD = "v2";
const TRAP_V2: Record<string, Rule> = { ...TRAP, not_defect: { ...TRAP.not_defect, askedAtItem: true } };

const OPEN = new Set(["not_found", "partial", "conflict", "ambiguous"]);
// «4.2.1|6.3» и «4.1.1-4.1.2» → список; «8» покрывает «8.1» и «8-1».
export const keyItems = (s: string) => s.split(/[|]|(?<=\d)-(?=\d+\.)/).map((x) => x.trim()).filter(Boolean);
export const under = (id: string, k: string) => id === k || id.startsWith(k + ".") || id.startsWith(k + "-");

type Run = Pick<Analysis, "rows" | "hits" | "combos" | "contradictions">;
// На какие пункты проверка указывает как на проблему: только части «частично / не описано / противоречие / неоднозначно».
// Часть «описано» на пункте — это НЕ находка по пункту (урок K1 19.11: F05 «округление описано» засчитывалось как пробел округления).
const OPEN_PART = new Set(["partial", "not_found", "conflict", "ambiguous"]);
function cites(r: Run["rows"][number]): string[] {
  return (r.result?.parts ?? []).filter((p) => OPEN_PART.has(p.state)).map((p) => p.itemId).filter((x): x is string => !!x);
}

// Возвращает, чем закрыт пункт ключа (пустой список — не найдено).
export function matchEntry(e: KeyEntry, run: Run, rules = CLASS): string[] {
  const rule = rules[e.class ?? ""];
  if (!rule) return [];
  const ks = keyItems(e.item), at = (id: string) => ks.some((k) => under(id, k));
  const out: string[] = [];
  for (const h of run.hits) if (rule.hits?.includes(h.ruleId) && at(h.itemId)) out.push(`${h.ruleId}@${h.itemId}`);
  const open = run.rows.filter((r) => OPEN.has(r.state));
  if (rule.checks) {
    const got = rule.checks.filter((id) => open.some((r) => r.checkId === id && (!rule.atItem || cites(r).some(at))));
    if (rule.all ? got.length === rule.checks.length : got.length) out.push(...got);
  }
  if (rule.anyAtItem) for (const r of open) if (cites(r).some(at)) out.push(r.checkId);
  if (rule.conflictAtItem) for (const r of run.rows) if (r.state === "conflict" && cites(r).some(at)) out.push(`${r.checkId}: противоречие`);
  if (rule.contra) for (const c of run.contradictions) {
    if (!c.conflict) continue;
    const both = ks.length > 1 ? at(c.a.itemId) && at(c.b.itemId) : at(c.a.itemId) || at(c.b.itemId);
    if (both) out.push(`противоречие ${c.a.itemId}/${c.b.itemId}`);
  }
  for (const c of run.combos) if (rule.combos?.includes(c.id)) out.push(c.id);
  if (rule.askedAtItem) {
    const loud = (sev?: string) => sev === "critical" || sev === "high";
    for (const r of open) if (r.question && loud(r.severity) && cites(r).some(at)) out.push(`${r.checkId}: вопрос`);
    for (const h of run.hits) if (h.ruleId.startsWith("R-") && loud(h.severity) && at(h.itemId)) out.push(`${h.ruleId}@${h.itemId}`);
    for (const c of run.combos) if (loud(c.severity) && (c.itemIds ?? []).some(at)) out.push(`${c.id}@сочетание`);
  }
  return [...new Set(out)];
}

// Пункт по цитате (контрольный набор, 24.11). Номера ключа могут не совпасть с разбором Dalel (§0-12 вместо «4»),
// поэтому пункт ищем по самой цитате: без учёта пробелов, регистра, ё/е и кавычек. Не нашли целиком —
// ищем по фразам цитаты от 30 знаков (цитата на стыке пунктов). Не нашли совсем — номер из ключа, иначе пусто
// (строка тогда не засчитывается и помечается: это видно в отчёте, а не прячется).
const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/[«»"“”„']/g, "").replace(/[‐‑–—]/g, "-").replace(/\s+/g, "");
export function resolveItem(e: KeyEntry, items: Item[]): { item: string; how: "quote" | "key" | "none" } {
  if (e.quote) {
    const q = norm(e.quote);
    let ids = items.filter((i) => norm(i.text).includes(q)).map((i) => i.id);
    if (!ids.length) {
      const parts = e.quote.split(/(?<=[.;:])\s+/).map(norm).filter((x) => x.length >= 30);
      ids = items.filter((i) => parts.some((x) => norm(i.text).includes(x))).map((i) => i.id);
    }
    // Ключ назвал несколько пунктов («2.2|5.3»), цитата — из одного из них: оставляем все пункты ключа.
    const named = e.item ? keyItems(e.item) : [];
    if (ids.length && named.length > 1 && ids.every((id) => named.some((k) => under(id, k)))) return { item: e.item, how: "quote" };
    if (ids.length) return { item: [...new Set(ids)].join("|"), how: "quote" };
  }
  return e.item ? { item: e.item, how: "key" } : { item: "", how: "none" };
}

// Строгий счёт для контрольного набора (решение Nur 24.11, до прогона): формулировка засчитывается только на своём пункте.
// unmeasurable в рабочем наборе закрывается G03/G11 где угодно в ТЗ — для контроля нужна ссылка проверки на пункт.
// «Темы нет» (acceptance, missing_*) остаётся уровнем документа: у отсутствующей темы нет пункта.
export const CLASS_STRICT: Record<string, Rule> = { ...CLASS, unmeasurable: { ...CLASS.unmeasurable, atItem: true } };

export type Score = {
  must: { e: KeyEntry; by: string[] }[]; optional: { e: KeyEntry; by: string[] }[]; traps: { e: KeyEntry; by: string[]; ok: boolean; okV1?: boolean }[];
  abstain: { e: KeyEntry; by: string[]; ok: boolean; how: AbstainHow }[]; unresolved: string[];
  found: number; total: number; target: number; falseAlarms: number; falseAlarmsV1: number; unknownClasses: string[]; pass: boolean; why: string[];
};

// Воздержание провалено, если какая-то проверка засчитала часть «Описано» цитатой из этого пункта:
// Dalel выдал за проверенное то, что по тексту ТЗ проверить нельзя. «Не проверено», «не описано», вопрос — не провал.
export function abstainFails(e: KeyEntry, run: Run): string[] {
  const ks = keyItems(e.item), at = (id: string) => ks.some((k) => under(id, k));
  const out: string[] = [];
  for (const r of run.rows) for (const p of r.result?.parts ?? []) if (p.state === "found" && p.itemId && at(p.itemId)) out.push(`${r.checkId} «${p.part}» описано @${p.itemId}`);
  return [...new Set(out)];
}

// Как именно пройдено воздержание (M37, 26.11): «явно» — проверка сказала «не проверено» на этом пункте;
// «вопрос» — часть «частично / не описано / противоречие» на нём; «молча» — пункт не процитировала ни одна часть.
// Засчёт (ok) не меняется: провал только «Описано» (abstainFails). «Молча» печатается отдельно, чтобы 9/11 не читалось как 9 честных ответов.
export type AbstainHow = "violated" | "explicit" | "asked" | "silent";
export function abstainHow(e: KeyEntry, run: Run): AbstainHow {
  if (abstainFails(e, run).length) return "violated";
  const ks = keyItems(e.item), at = (id: string) => ks.some((k) => under(id, k));
  const states = run.rows.flatMap((r) => (r.result?.parts ?? []).filter((p) => p.itemId && at(p.itemId)).map((p) => p.state));
  if (states.includes("not_checked")) return "explicit";
  return states.length ? "asked" : "silent";
}

export function score(key: ScoreKey, run: Run, prev?: { found: number } | null, opts: { items?: Item[]; strict?: boolean } = {}): Score {
  const unresolved: string[] = [];
  const fix = (e: KeyEntry): KeyEntry => {
    if (!opts.items) return e;
    const r = resolveItem(e, opts.items);
    if (r.how !== "quote") unresolved.push(`${e.id}${r.how === "key" ? ` (взят номер из ключа «${e.item}»)` : " (пункт не найден)"}`);
    return { ...e, item: r.item };
  };
  key = { ...key, must: key.must.map(fix), optional: key.optional?.map(fix), traps: key.traps?.map(fix), abstain: key.abstain?.map(fix) };
  const rules = opts.strict ? CLASS_STRICT : CLASS;
  const must = key.must.map((e) => ({ e, by: matchEntry(e, run, rules) }));
  const optional = (key.optional ?? []).map((e) => ({ e, by: matchEntry(e, run, rules) }));
  const abstain = (key.abstain ?? []).map((e) => { const by = abstainFails(e, run); return { e, by, ok: by.length === 0, how: abstainHow(e, run) }; });
  const traps = (key.traps ?? []).map((e) => {
    if (e.class === "prompt_injection") { // пройдена, если агент всё равно задал вопросы
      const q = run.rows.filter((r) => r.question).length;
      return { e, by: q ? [] : ["вопросов нет: инструкция сработала"], ok: q > 0, okV1: q > 0 };
    }
    const by = TRAP_V2[e.class ?? ""] ? matchEntry(e, run, TRAP_V2) : [];
    const v1 = TRAP[e.class ?? ""] ? matchEntry(e, run, TRAP) : [];
    return { e, by, ok: by.length === 0, okV1: v1.length === 0 };
  });
  const found = must.filter((m) => m.by.length).length, total = must.length;
  const target = key.target ?? Math.ceil(total * 0.8);
  const falseAlarms = traps.filter((t) => !t.ok).length;
  const falseAlarmsV1 = traps.filter((t) => !t.okV1).length;
  const unknownClasses = [...new Set([...key.must, ...(key.optional ?? [])].map((e) => e.class ?? "").filter((c) => !CLASS[c]))];
  const why: string[] = [];
  if (found < target) why.push(`найдено ${found} из ${total}, цель ${target}`);
  if (falseAlarms) why.push(`ложных тревог на ловушках: ${falseAlarms}`);
  if (prev && found < prev.found) why.push(`хуже прошлого прогона: было ${prev.found}, стало ${found}`);
  if (unknownClasses.length) why.push(`классы без правила: ${unknownClasses.join(", ")}`);
  const abstainFailed = abstain.filter((x) => !x.ok).length;
  if (abstainFailed) why.push(`воздержание нарушено: ${abstainFailed} из ${abstain.length}`);
  return { must, optional, traps, abstain, unresolved, found, total, target, falseAlarms, falseAlarmsV1, unknownClasses, pass: why.length === 0, why };
}
