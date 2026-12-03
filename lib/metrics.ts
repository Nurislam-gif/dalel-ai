// Три отдельные метрики отчёта (диагностика PayFlow 03.12, tests/diagnostic-payflow-0312.md). Только код, без ИИ.
// Не складываются в одно число: каждая показывает свою слабость.
//  1. Охват пунктов: на сколько пунктов сослалась хоть одна проверка, правило или риск. ИИ при этом читал ВСЕ пункты:
//     «без ссылки» = «ИИ не взял отсюда цитату», а не «не читал». Это не охват требований: заголовки, термины
//     и примеры JSON тоже пункты, отделить их может только человек.
//  2. Охват частей: сколько частей проверок получили ответ (не «не проверено»).
//  3. Доказательства: сколько «Описано» подтвердила перепроверка ИИ; без перепроверки точность «Описано» — на человеке.
import type { PartResult } from "./check-ai.ts";

export type Metrics = {
  items: number; itemsCited: number;
  parts: number; partsAnswered: number;
  described: number; describedRechecked: number; describedConfirmed: number; rejectedByRecheck: number; recheckFailed: number;
};

type ResultLike = { parts: PartResult[] };

export function reportMetrics(results: (ResultLike | undefined | null)[], items: number, uncovered: string[]): Metrics {
  const rs = results.filter((r): r is ResultLike => !!r);
  const parts = rs.flatMap((r) => r.parts);
  // recheck: undefined — перепроверки не было; null — вызов упал (не «снято»); объект — ответ.
  const rechecked = parts.filter((p) => !!p.recheck);
  const failed = parts.filter((p) => p.recheck === null);
  return {
    items, itemsCited: Math.max(0, items - uncovered.length),
    parts: parts.length, partsAnswered: parts.filter((p) => p.state !== "not_checked").length,
    described: parts.filter((p) => p.state === "found").length + rechecked.filter((p) => p.state === "ambiguous").length + failed.length,
    describedRechecked: rechecked.length,
    describedConfirmed: rechecked.filter((p) => p.state === "found").length,
    rejectedByRecheck: rechecked.filter((p) => p.state === "ambiguous").length,
    recheckFailed: failed.length,
  };
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function metricsLines(m: Metrics): string[] {
  return [
    `Охват пунктов: на ${m.itemsCited} из ${m.items} (${pct(m.itemsCited, m.items)}) сослалась проверка, правило или риск. ИИ читал все ${m.items}; остальные прочитайте сами.`,
    `Охват частей: ответ получили ${m.partsAnswered} из ${m.parts} частей проверок (${pct(m.partsAnswered, m.parts)}).`,
    m.describedRechecked
      ? `Доказательства: «Описано» ${m.described}; перепроверено ${m.describedRechecked}, подтверждено ${m.describedConfirmed}, снято ${m.rejectedByRecheck}${m.recheckFailed ? `; перепроверка не ответила ${m.recheckFailed} — повторите прогон` : ""}.`
      : m.recheckFailed
      ? `Доказательства: «Описано» ${m.described}; перепроверка не ответила ни разу (${m.recheckFailed}) — повторите прогон.`
      : `Доказательства: «Описано» ${m.described}; перепроверка выключена — точность «Описано» проверьте по цитатам.`,
  ];
}
