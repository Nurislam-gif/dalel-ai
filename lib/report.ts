// Сочетания, слияние и пункты без проверки (PLAN §3 п.8–9, п.11; docs/PROMPTS-and-SCHEMAS.md §10). Только код.
import type { Item } from "./parse.ts";
import type { RunAllRow } from "./run-all.ts";
import type { TextHit } from "./text-rules.ts";
import type { Confirmed } from "./contradictions.ts";
import { checkForParam } from "./contradictions.ts";

export type Combo = {
  id: string; title: string; severity: "critical" | "high"; to: string;
  itemIds: string[]; checkIds: string[]; // checkIds: проверки, чьи находки слиты в эту карточку
  quotes: { itemId: string; quote: string }[]; text: string; why: string;
};

const OPEN = new Set(["partial", "not_found", "ambiguous", "conflict"]);
const AUTO_RETRY = /автоматическ\p{L}*[^.]{0,80}повтор|повтор\p{L}*[^.]{0,80}автоматическ|автоповтор/iu;
const RETRY_ADVICE = /повтори\p{L}*\s+(попытк|позже|операци|перевод)|попробуйте\s+(ещё|еще|снова|позже)/iu;
const BALANCE = /(?<![\p{L}])(остат(ок|ка|ке|ки|ков|кам|ками|ках|ку)|баланс\p{L}*|лимит\p{L}*)(?![\p{L}])/iu;
const short = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function findCombos(rows: RunAllRow[], items: Item[]): Combo[] {
  const row = (id: string) => rows.find((r) => r.checkId === id);
  const open = (id: string) => { const r = row(id); return !!r && OPEN.has(r.state); };
  const out: Combo[] = [];

  // 1. Автоповтор + нет защиты от дублей (F02 не found) → critical «двойное списание».
  const retry = items.filter((i) => AUTO_RETRY.test(i.text));
  if (retry.length && open("F02")) {
    out.push({
      id: "R-retry", title: "Автоповтор без защиты от дублей", severity: "critical", to: "ИТ",
      itemIds: retry.map((i) => i.id), checkIds: ["F02"].filter((id) => row(id)), // G08 остаётся своей карточкой: у неё другой вопрос
      quotes: retry.map((i) => ({ itemId: i.id, quote: short(i.text) })),
      text: `[${retry.map((i) => i.id).join(", ")}] Запрос повторяется автоматически, а защита от повтора в ТЗ не описана. Как повтор защищён от второго списания: какой идентификатор операции и что возвращается при повторе?`,
      why: "повтор без защиты = двойное списание денег клиента",
    });
  }
  // 2. Тайм-аут не описан (F03 открыта) + совет клиенту «повторите» → critical.
  const advice = items.filter((i) => RETRY_ADVICE.test(i.text));
  if (advice.length && open("F03")) {
    out.push({
      id: "R-advice", title: "Совет «повторите» при неизвестном итоге", severity: "critical", to: "ИТ",
      itemIds: advice.map((i) => i.id), checkIds: ["F03"],
      quotes: advice.map((i) => ({ itemId: i.id, quote: short(i.text) })),
      text: `[${advice.map((i) => i.id).join(", ")}] Клиенту советуют повторить, но не описано, как узнать итог первой операции. Как клиент и система узнают, прошла ли первая операция, прежде чем повторять?`,
      why: "повтор после тайм-аута, когда первая операция прошла, = двойное списание",
    });
  }
  // 3. Деньги без правила одновременных списаний (часть F04) → high.
  // Гонка возможна, только если в ТЗ есть общий остаток или лимит, который две операции могут проверить одновременно.
  // Нет ни остатка, ни баланса, ни лимита — риск ложный (24.11: сработал на D-счетах, K7-процессинге, K8; в A и B остаток есть).
  const f04 = row("F04");
  const conc = f04?.result?.parts.find((p) => /одновременн|параллельн/i.test(p.part));
  const shared = items.some((i) => BALANCE.test(i.text));
  if (shared && conc && (conc.state === "not_found" || conc.state === "partial")) {
    out.push({
      id: "R-concurrency", title: "Одновременные списания", severity: "high", to: "ИТ",
      itemIds: [...new Set(f04!.result!.parts.filter((p) => p.exists && p.itemId).map((p) => p.itemId!))],
      checkIds: [], quotes: [],
      text: "Как остаток и лимит проверяются, если по одному счёту одновременно идут две операции: блокировка, атомарное списание или очередь?",
      why: "две параллельные операции могут пройти проверку остатка и лимита обе и увести счёт в минус",
    });
  }
  // 4. Персональные данные (F13 или G10) без журнала аудита (F12 не найден) → high.
  const pd = ["F13", "G10"].find((id) => row(id) && row(id)!.state !== "not_applicable");
  if (pd && row("F12")?.state === "not_found") {
    out.push({
      id: "R-pd-audit", title: "Персональные данные без журнала", severity: "high", to: "ИБ",
      itemIds: [], checkIds: [], quotes: [],
      text: "Персональные данные клиентов обрабатываются, а журнал доступа к ним не описан. Кто и когда смотрел данные клиента, где это записывается и сколько хранится?",
      why: "без журнала нельзя расследовать утечку персональных данных",
    });
  }
  return out;
}

// Подтверждённое противоречие переводит связанную проверку в «конфликт» (§11 п.1) и даёт вопрос «согласовать».
export function applyConflicts(rows: RunAllRow[], confirmed: Confirmed[], items: Item[]): RunAllRow[] {
  void items;
  return rows.map((r) => {
    const mine = confirmed.filter((c) => c.conflict && checkForParam(c.param) === r.checkId);
    if (!mine.length || r.state === "not_applicable") return r;
    const c = mine[0];
    const q = `[${c.a.itemId}, ${c.b.itemId}] Одно значение указано по-разному: «${c.a.amount.raw}» в ${c.a.itemId} и «${c.b.amount.raw}» в ${c.b.itemId}. Какое значение верное и кто его утверждает?`;
    return {
      ...r, state: "conflict",
      question: {
        id: `Q-${r.checkId}-conflict`, findingIds: [c.id], to: r.to, kind: "complete", text: q, lead: "Ещё не описано",
        // «Почему важно» — из пакета проверки; значения уже в тексте вопроса, пояснение ИИ сюда не кладём.
        why: r.question?.why || `в ${c.a.itemId} и ${c.b.itemId} один параметр с разными значениями`,
        expectedAnswerElements: r.question?.expectedAnswerElements.filter((e) => !/одно ли значение/i.test(e)) ?? [], state: "open",
      },
    } as RunAllRow;
  });
}

// Пункты, на которые не сослалась ни одна проверка, правило, сочетание или противоречие (§10 п.1).
export function uncoveredItems(items: Item[], rows: RunAllRow[], hits: TextHit[], combos: Combo[], confirmed: Confirmed[], suspicious: string[]): string[] {
  const seen = new Set<string>(suspicious);
  for (const r of rows) for (const p of r.result?.parts ?? []) if (p.itemId && p.exists) seen.add(p.itemId);
  for (const h of hits) seen.add(h.itemId);
  for (const c of combos) c.itemIds.forEach((id) => seen.add(id));
  for (const c of confirmed) { seen.add(c.a.itemId); seen.add(c.b.itemId); }
  // Пункты «§N-M» (абзацы без номера) пропускаем, только если в ТЗ есть нумерованные пункты: тогда это вступление.
  // ТЗ совсем без номеров (K8, .docx) иначе давало «без проверки · 0» при 186 пунктах — ложное «всё просмотрено» (30.11).
  const numbered = items.some((i) => !i.id.startsWith("§"));
  return items.filter((i) => !seen.has(i.id) && !(numbered && i.id.startsWith("§"))).map((i) => i.id);
}
