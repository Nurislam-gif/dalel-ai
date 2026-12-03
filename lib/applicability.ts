// Применимость проверок (PLAN §3 п.4). Только код, без ИИ.
// Неприменимая проверка не исчезает: получает not_applicable с причиной (general.json conditionsNote).
import type { Item } from "./parse.ts";

export type Check = {
  id: string; title: string; parts: string[]; severity: "critical" | "high" | "medium";
  to: string; why: string; question: string; appliesWhen: string; expectedAnswerElements: string[];
  v: number; block: string; dependsOn?: string[]; projectQuestion?: boolean;
};
export type Pack = {
  name: string; version: string; checks: Check[]; conditions?: Record<string, string>;
  blocks?: string[]; detect?: string;
};
export type Domain = "fintech" | "general";

export type PlannedCheck = {
  checkId: string; v: number; title: string; pack: string; severity: Check["severity"]; block: string;
  applicable: boolean;
  reason: string; // почему применима или нет — видно в «покрытии»
  evidenceItemId: string | null; // пункт, где нашлось слово условия
  waitsFor: string[]; // dependsOn: вопрос задаём после этих проверок
};

// В финтехе общая проверка не вызывается: её заменяет финтех-проверка (docs/CHECK-MATRIX.md).
// G05 заменяется F03 только частично, поэтому остаётся.
export const REPLACED_IN_FINTECH: Record<string, string> = {
  G09: "F02",
  G10: "F12/F13",
  G14: "F10",
};

const CONDITION_LABEL: Record<string, string> = { credit: "кредитный продукт" };
const SEV_ORDER = { critical: 0, high: 1, medium: 2 } as const;

// \b в JS понимает только латиницу: заменяем на границу для любых букв.
export function toRegex(src: string): RegExp {
  return new RegExp(src.replace(/\\b/g, "(?![\\p{L}\\p{N}])"), "iu");
}

// «в ТЗ есть отказ/одобрение (отказ|одобр|провер)» → /отказ|одобр|провер/
export function conditionRegex(desc: string): RegExp {
  const m = desc.match(/\(([^()]*)\)\s*$/);
  const src = m && m[1].includes("|") ? m[1] : desc.replace(/\s*\(.*\)\s*$/, "");
  // Каждое слово — с начала слова: «форма» не должна находиться внутри «информационных».
  const alts = src.split("|").map((a) => `(?<![\\p{L}\\p{N}])(?:${a.trim()})`);
  return toRegex(alts.join("|"));
}

// Какие слова дали подсказку «финтех» — показываем аналитику: «списание ×18» в ТЗ больницы — это медикаменты,
// а не деньги клиентов (K8 24.11). Словами финтех от бухгалтерии не отличить, поэтому решает человек, код только подсказывает.
export function domainWords(items: Item[], fintech: Pack, top = 4): [string, number][] {
  if (!fintech.detect) return [];
  const re = new RegExp(toRegex(fintech.detect).source, "giu");
  const n = new Map<string, number>();
  for (const i of items) for (const m of i.text.matchAll(re)) { const w = m[0].toLowerCase(); n.set(w, (n.get(w) ?? 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top);
}

// Отрасль для скриптов: финтех всегда (Nur 02.12). DALEL_DOMAIN=general оставлен только для опытов в скриптах.
export function domainFrom(env: string | undefined, items: Item[], fintech: Pack): Domain {
  return env === "general" ? "general" : domainFor(items, fintech);
}

export function suggestDomain(items: Item[], fintech: Pack): Domain | null {
  if (!fintech.detect) return null;
  const re = new RegExp(toRegex(fintech.detect).source, "giu");
  const hits = items.reduce((n, i) => n + (i.text.match(re)?.length ?? 0), 0);
  return hits >= 3 ? "fintech" : null; // только подсказка: выбирает пользователь
}

// Предупреждение перед проверкой (Nur 03.12): в тексте почти нет денежных слов → «похоже, не финтех-ТЗ».
// Только предупреждение: проверки не выключаются, пользователь может проверить всё равно. Без ИИ.
// Ловит ТЗ вроде K1 (1С-зарплата). K8 (больница) НЕ ловит: там «списание» ×18, «счет» ×6 — словами учёт от денег не отличить (PLAN §6).
export function nonFintechWarning(items: Item[], fintech: Pack): boolean {
  if (!fintech.detect || !items.length) return false; // нет словаря — не пугаем ложным предупреждением
  return suggestDomain(items, fintech) === null;
}

// Отрасль, которую видит аналитик на странице и берут скрипты (run-all, score, save-demo).
// Nur 02.12: продукт только для финтеха — финтех-проверки запускаются всегда, по словам ничего не выключаем.
// Неприменимость отдельных проверок (кредит F14–F18 и т.п.) решает planChecks по условиям, как раньше.
// suggestDomain/domainWords остаются для будущих отраслей (PLAN §13).
export function domainFor(_items: Item[], _fintech: Pack): Domain {
  return "fintech";
}

export function planChecks(items: Item[], domain: Domain, general: Pack, fintech: Pack): PlannedCheck[] {
  const conds: Record<string, string> = { ...(general.conditions ?? {}), ...(fintech.conditions ?? {}) };
  // Примеры кода и JSON не считаем: «creditAccount» в примере запроса — не кредитный продукт.
  const isCode = (t: string) => /[{}]/.test(t) && /"\w+"\s*:/.test(t);
  // Пункт-исключение («Вне рамок: кредитные карты…») не включает проверку: упоминание там значит «этого нет» (M26, W23 24.11).
  const isExclusion = (t: string) => /(?<![\p{L}])(вне\s+рамок|за\s+рамками|не\s+вход(ит|ят)\s+в\s+(рамки|объ[её]м|проект))/iu.test(t);
  const findItem = (re: RegExp) => items.find((i) => !isCode(i.text) && !isExclusion(i.text) && re.test(i.text)) ?? null;

  const plan: PlannedCheck[] = [];
  for (const [pack, isFintech] of [[general, false], [fintech, true]] as const) {
    for (const c of pack.checks) {
      const base = {
        checkId: c.id, v: c.v, title: c.title, pack: pack.name, severity: c.severity, block: c.block,
        waitsFor: c.dependsOn ?? [], evidenceItemId: null as string | null,
      };
      if (isFintech && domain !== "fintech") {
        plan.push({ ...base, applicable: false, reason: "отрасль «Общее»: финтех-проверки не запускаются" });
        continue;
      }
      if (!isFintech && domain === "fintech" && REPLACED_IN_FINTECH[c.id]) {
        plan.push({ ...base, applicable: false, reason: `в финтехе вместо неё ${REPLACED_IN_FINTECH[c.id]}` });
        continue;
      }
      if (c.appliesWhen === "always") {
        plan.push({ ...base, applicable: true, reason: "нужна для любого ТЗ" });
        continue;
      }
      const desc = conds[c.appliesWhen];
      if (!desc) {
        // Неизвестное условие: сомнение → проверка запускается.
        plan.push({ ...base, applicable: true, reason: `условие «${c.appliesWhen}» не описано в пакете — запускаем` });
        continue;
      }
      const re = conditionRegex(desc);
      const it = findItem(re);
      const label = /\([^()]*\|[^()]*\)\s*$/.test(desc) ? desc.replace(/\s*\([^()]*\)\s*$/, "") : (CONDITION_LABEL[c.appliesWhen] ?? `условие «${c.appliesWhen}»`);
      if (it) {
        const word = it.text.match(re)![0];
        plan.push({ ...base, applicable: true, evidenceItemId: it.id, reason: `${label}: «${word}» в пункте ${it.id}` });
      } else {
        plan.push({ ...base, applicable: false, reason: `${label}: в тексте ТЗ не найдено` });
      }
    }
  }

  // Порядок: сначала предпосылки (dependsOn), затем важность, затем блок (продукт раньше проекта).
  const blocks = general.blocks ?? [];
  const rank = (p: PlannedCheck) => [(p.applicable ? 0 : 10) + SEV_ORDER[p.severity], Math.max(0, blocks.indexOf(p.block))];
  plan.sort((a, b) => {
    const [sa, ba] = rank(a), [sb, bb] = rank(b);
    return sa - sb || ba - bb || a.checkId.localeCompare(b.checkId, "en", { numeric: true });
  });
  const byId = new Map(plan.map((p) => [p.checkId, p]));
  const out: PlannedCheck[] = [];
  const seen = new Set<string>();
  const visit = (p: PlannedCheck, stack: Set<string>) => {
    if (seen.has(p.checkId) || stack.has(p.checkId)) return; // цикл в пакете не валит разбор
    stack.add(p.checkId);
    for (const d of p.waitsFor) {
      const dep = byId.get(d);
      if (dep) visit(dep, stack);
    }
    seen.add(p.checkId);
    out.push(p);
  };
  for (const p of plan) visit(p, new Set());
  return out;
}
