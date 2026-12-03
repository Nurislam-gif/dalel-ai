"use client";
// Экран 2 «Отчёт» и экран 4 «Как работал агент» (PLAN §6, макет v2).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SEV, VERDICT, PART, cardType, cleanQuote, hasVerifiedQuote, humanize, plural, usd, sec, anchorId, type Card, type CodeView, type Run, type Summary } from "./shared.ts";
import { TypeTag, SourceTag, QCard, type OnDecide, type OnOwn } from "./questions.tsx";
import type { DocxImages } from "@/lib/docx.ts";
import { metricsLines } from "@/lib/metrics.ts";

// Число «докручивается» до значения за ~0,6 с; без анимации при prefers-reduced-motion.
function useCountUp(n: number): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || n === 0) { setV(n); return; }
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 600); setV(Math.round(n * (1 - Math.pow(1 - k, 3)))); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return v;
}
function Counter({ n, label }: { n: number; label: string }) {
  const v = useCountUp(n);
  return <div className="stat appear"><div className="num mono">{v}</div><div className="stat-label">{label}</div></div>;
}

// Свёрнутая группа внизу колонки находок: название, число и одна строка «что внутри». Пустая — серая строка без раскрытия.
function Fold({ title, n, hint, empty, children }: { title: string; n: number; hint: string; empty: string; children: ReactNode }) {
  if (n === 0) return <div className="fold empty"><span>{title} <span className="muted">· 0</span></span><span className="muted small">{empty}</span></div>;
  return (
    <details className="fold">
      <summary><span className="fold-t">{title} <span className="fold-n">{n}</span></span><span className="muted small">{hint}</span></summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

export function ReportScreen({ run, code, summary, cards, onDecide, onOwn, titleOf, goQuestions, images }: {
  run: Run; code: CodeView; summary: Summary | null; cards: Card[]; onDecide: OnDecide; onOwn: OnOwn;
  titleOf: (id: string) => string; goQuestions: () => void; images?: DocxImages | null;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const tzRef = useRef<HTMLDivElement>(null);
  const pick = (c: Card) => {
    setSel(c.key);
    const id = c.itemIds[0];
    const el = id ? document.getElementById(anchorId(id)) : null;
    const box = tzRef.current;
    if (el && box) box.scrollTo({ top: Math.max(0, el.offsetTop - 80), behavior: "smooth" }); // .tz — position: relative
  };
  const findings = cards.filter((c) => !c.project);
  const critical = findings.filter((c) => c.severity === "critical");
  const top = critical.slice(0, 3).length ? critical.slice(0, 3) : findings.slice(0, 3);
  const shown = all ? findings : top;
  // Полоска у пункта: тип самой важной находки, которая на него ссылается; подозрительный текст — оранжевая.
  const markOf = new Map<string, string>();
  for (const c of [...findings].reverse()) for (const id of c.itemIds) markOf.set(id, cardType(c).type);
  for (const id of code.suspicious) markOf.set(id, "susp");
  const selCard = findings.find((c) => c.key === sel);
  const selIds = new Set(selCard?.itemIds ?? []);
  const vague = run.hits.filter((h) => ["vague", "optional", "unmeasurable"].includes(h.kind));
  const clean = run.results.filter((r) => r.state === "found");
  const project = cards.filter((c) => c.project);
  const n = run.results.length, applicable = n - (summary?.counters.notApplicable ?? 0);
  const checked = applicable - (summary?.counters.notChecked ?? 0);
  let section = "";
  return (
    <section>
      {summary && (
        <>
          <div className="nextbar">
            <p><span className="muted">Ваш следующий шаг:</span> <b>{summary.nextStep}</b></p>
            <button className="btn" onClick={goQuestions}>К вопросам</button>
          </div>
          <h1 className="verdict">{VERDICT[summary.verdict]}</h1>
          <p className="muted">{summary.verdictWhy}</p>
          <div className="stats">
            <Counter n={summary.counters.critical} label="Критично" />
            <Counter n={summary.counters.needAnswer} label="Требуют ответа" />
            <Counter n={summary.counters.clean} label="Без замечаний" />
            <Counter n={summary.counters.notChecked} label="Не проверено" />
          </div>
          <p className="muted small">Проверено {checked} из {applicable} · применимо {applicable} из {n} · {usd(run.costUsd)} · {sec(run.ms)}</p>
        </>
      )}
      {images && images.count > 0 && <ImagesNote images={images} />}
      {run.stopped && <p className="banner t-susp">Остановлено по потолку цены {usd(run.maxUsd)}: часть проверок не запущена.</p>}
      {code.suspicious.map((id) => (
        <div role="note" className="banner t-susp" key={id}>
          <div className="grow">
            <p className="b">В ТЗ найдена инструкция для ИИ — не выполнялась</p>
            <blockquote className="quote"><span className="mono muted">{id}</span> «{code.items.find((i) => i.id === id)?.text}»</blockquote>
          </div>
          <span className="ttag t-susp">Подозрительный текст</span><span className="src">код</span>
        </div>
      ))}

      <div className="cols">
        <section aria-label="Текст ТЗ" className="panel tzcol">
          <div className="panel-head"><span>Текст ТЗ</span><span>подсвечены пункты с находками</span></div>
          <div className="tz" ref={tzRef}>
            {code.items.map((i) => {
              const head = i.section && i.section !== section ? (section = i.section) : null;
              const m = markOf.get(i.id);
              return (
                <div key={i.id}>
                  {head && <div className="tz-sec">{head}</div>}
                  <div id={anchorId(i.id)} className={`tz-item ${m ? `t-${m} marked` : ""} ${selIds.has(i.id) ? "sel" : ""}`}>
                    <span className="mono muted">{i.id}</span><span>{i.text}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section aria-label="Находки" className="fcol">
          <div className="row-between"><h2 className="h2">Находки <span className="muted">· {findings.length}</span></h2><span className="muted small">сначала критичные · клик раскрывает цитату и пункт в ТЗ</span></div>
          {shown.map((c) => {
            const open = sel === c.key, q = c.quotes[0];
            // Короткий заголовок — название проверки; если оно совпадает с вопросом, второй раз не пишем.
            const name = c.title && c.title !== c.question ? c.title : null;
            return (
              <button key={c.key} aria-expanded={open} className={`finding appear t-${cardType(c).type} ${open ? "on" : ""}`} onClick={() => (open ? setSel(null) : pick(c))}>
                <span className="fhead"><TypeTag c={c} /><b className={c.severity === "critical" ? "sev-crit" : ""}>{SEV[c.severity]}</b><span className="muted">→ {c.to}</span><span className="push"><SourceTag c={c} /></span></span>
                {name && <span className="fname">{name}</span>}
                <span className="fq">{c.question}</span>
                {q && (open
                  ? c.quotes.map((x) => <span key={x.itemId} className="quote block"><span className="mono muted">{x.itemId}</span> «{cleanQuote(x.quote)}»</span>)
                  : <span className="fref"><span className="mono">{c.quotes.map((x) => x.itemId).join(", ")}</span> · {hasVerifiedQuote(c) ? "показать цитату" : "показать пункт"}</span>)}
              </button>
            );
          })}
          {findings.length > top.length && (
            <button className="btn ghost" onClick={() => setAll(!all)}>{all ? "Свернуть" : `Ещё ${findings.length - top.length} ${plural(findings.length - top.length, "находка", "находки", "находок")}`}</button>
          )}

          <h3 className="h3 folds-h">Что ещё есть в отчёте</h3>
          <div className="folds">
            {run.metrics && (
              <Fold title="Три метрики" n={3} hint="Считаются отдельно и не складываются в одну оценку." empty="">
                {metricsLines(run.metrics).map((l, k) => <p key={k} className="small">{l}</p>)}
              </Fold>
            )}
            <Fold title="Пункты без ссылки" n={run.uncovered.length} hint="ИИ читал эти пункты, но ни одна проверка не взяла из них цитату. «Без ссылки» ≠ «всё хорошо», прочитайте их сами."
              empty="каждый пункт попал хотя бы в одну проверку">
              <p className="mono small">{run.uncovered.join(" · ")}</p>
            </Fold>
            <Fold title="Размытые формулировки" n={vague.length} hint="Слова без числа, срока или ответственного. Нашёл код по правилам, без ИИ." empty="код не нашёл размытых слов">
              {vague.map((h, k) => <p key={k} className="small"><span className="mono muted">{h.itemId}</span> «{h.match}» · {h.reason}</p>)}
            </Fold>
            <Fold title="Вопросы о проекте" n={project.length} hint="Полезно уточнить, но это не дефекты ТЗ. На вердикт не влияют." empty="нет">
              <div className="stack">{project.map((c) => <QCard key={c.key} c={c} onDecide={onDecide} onOwn={onOwn} titleOf={titleOf} />)}</div>
            </Fold>
            <Fold title="Без замечаний" n={clean.length} hint="Проверки, где нужное описано и цитату сверил код. Проверьте, что засчитано верно." empty="ни одна проверка не прошла полностью">
              {clean.map((r) => (
                <div key={r.checkId} className="part st-found">
                  <b>{r.title}</b>
                  {r.parts?.filter((p) => p.quote).map((p, k) => <div key={k} className="small"><span className="muted">{p.part}:</span> <span className="mono muted">{p.itemId}</span> «{cleanQuote(p.quote!)}»</div>)}
                </div>
              ))}
            </Fold>
          </div>
        </section>
      </div>
      {run.contradictions.filter((c) => !c.conflict).map((c) => (
        <p key={c.id} className="muted small">Похоже на противоречие, но {c.error ? "ИИ не ответил, проверьте сами" : "ИИ считает, что условия разные"}: «{c.a.amount.raw}» в {c.a.itemId} и «{c.b.amount.raw}» в {c.b.itemId}. {c.evidence}</p>
      ))}
    </section>
  );
}

// Экран 4: итог, конвейер шагов (код — прямоугольник, ИИ — капсула), таблица по каждой проверке.
// Этап 1 (03.12): изображения из .docx. Только счёт и подписи из файла; тип изображения не определяем,
// с проверками не связываем, вердикт и счётчики не меняем.
function ImagesNote({ images }: { images: DocxImages }) {
  const n = images.count;
  const anyCaption = images.captions.some((c) => c !== null);
  return (
    <div role="note" className="banner t-own">
      <div className="grow">
        <p className="b">Ограничение анализа: в файле {n} {plural(n, "изображение", "изображения", "изображений")}</p>
        {anyCaption && (
          <>
            <p className="muted small">Подписи из файла (как написаны в документе):</p>
            <ul className="small">
              {images.captions.map((c, i) => <li key={i}>{c ?? <span className="muted">изображение без подписи</span>}</li>)}
            </ul>
          </>
        )}
        <p className="small">Содержимое изображений не анализировалось. Требования внутри них могли остаться непроверенными: проверьте их вручную.</p>
      </div>
      <span className="ttag t-own">Не анализировалось</span><span className="src">код</span>
    </div>
  );
}

export function AgentScreen({ run, code, summary, cards }: { run: Run | null; code: CodeView; summary: Summary | null; cards: Card[] }) {
  const results = run?.results ?? [];
  const ran = results.filter((r) => r.state !== "not_applicable" && r.state !== "skipped_budget");
  const cached = ran.filter((r) => r.cached).length;
  const calls = ran.length - cached + (run?.contradictions.length ?? 0);
  const dropped = ran.flatMap((r) => r.parts ?? []).filter((p) => p.why.startsWith("цитата не подтвердилась")).length;
  const sections = new Set(code.items.map((i) => i.section)).size;
  const titles = new Map<string, string>([...code.plan.map((p) => [p.checkId, p.title] as [string, string]), ...results.map((r) => [r.checkId, r.title] as [string, string])]);
  const titleOf = (id: string) => titles.get(id) ?? "другая проверка";
  const applicable = code.plan.filter((p) => p.applicable).length;
  const conf = run?.contradictions.filter((c) => c.conflict).length ?? 0;
  const nodes: [string, boolean, string][] = [
    ["Разбор", false, `${code.items.length} ${plural(code.items.length, "пункт", "пункта", "пунктов")}`],
    ["Правила по тексту", false, `${code.hits.length} ${plural(code.hits.length, "находка", "находки", "находок")}`],
    ["Применимость", false, `${applicable} из ${code.plan.length}`],
    ["Проверки", true, run ? `${ran.length} ${plural(ran.length, "проверка", "проверки", "проверок")}` : "ещё не запускали"],
    ["Доказательства", false, run ? `отброшено ${dropped}` : "—"],
    ["Противоречия", true, run ? `подтверждено ${conf}` : "—"],
    ["Сочетания", false, run ? `${run.combos.length} ${plural(run.combos.length, "риск", "риска", "рисков")}` : "—"],
    ["Итог и вопросы", false, summary ? `${summary.blocking.length} блокирующих` : "—"],
  ];
  const rows = [
    ["Разбор", "код", `ТЗ разбито на ${code.items.length} ${plural(code.items.length, "пункт", "пункта", "пунктов")} в ${sections} ${plural(sections, "разделе", "разделах", "разделах")}`],
    ["Правила по тексту", "код", `${code.hits.length} размытых, пустых и необязательных мест${code.suspicious.length ? `; инструкция для ИИ в ${code.suspicious.join(", ")}, не выполнялась` : ""}`],
    ["Применимость", "код", `${applicable} ${plural(applicable, "проверка применима", "проверки применимы", "проверок применимы")}, ${code.plan.length - applicable} не применимы, у каждой причина`],
    ["Проверки", "ИИ", run ? `${ran.length} проверок, ${cached} из кэша, ${run.model}${run.stopped ? ", остановлено по потолку цены" : ""}` : "—"],
    ["Доказательства", "код", run ? `каждая цитата ИИ сверена с текстом дословно; не подтвердилось ${dropped}` : "—"],
    ["Противоречия", "код + ИИ", run ? `кандидатов ${run.contradictions.length}, подтверждено ${conf}` : "—"],
    ["Сочетания", "код", run ? (run.combos.map((c) => c.title).join("; ") || "не найдено") : "—"],
    ["Итог и вопросы", "код", summary ? `${VERDICT[summary.verdict]}; вопросов ${cards.length}, блокирующих ${summary.blocking.length}` : "—"],
  ];
  return (
    <section>
      <h1 className="h1">Как работал агент</h1>
      <div className="stats five">
        <div className="stat"><div className="num mono">{run ? sec(run.ms) : "—"}</div><div className="stat-label">время</div></div>
        <div className="stat"><div className="num mono">{run ? calls : "—"}</div><div className="stat-label">{plural(calls, "вызов ИИ", "вызова ИИ", "вызовов ИИ")}</div></div>
        <div className="stat"><div className="num mono">{run ? cached : "—"}</div><div className="stat-label">из кэша</div></div>
        <div className="stat"><div className="num mono">{run ? dropped : "—"}</div><div className="stat-label">цитат отброшено кодом</div></div>
        <div className="stat"><div className="num mono">{run ? usd(run.costUsd) : "—"}</div><div className="stat-label">стоимость{run ? ` · потолок ${usd(run.maxUsd)}` : ""}</div></div>
      </div>
      <section aria-label="Конвейер шагов" className="panel pipeline">
        <div className="legend"><span><i className="node-key" />код: правила, без ИИ</span><span><i className="node-key ai" />ИИ: ответ проверяет код</span></div>
        <ol className="pipe">
          {nodes.map(([label, ai, sub], k) => (
            <li key={label}>
              <div className={`node ${ai ? "ai" : ""}`}><b>{label}</b><span>{sub}</span></div>
              {k < nodes.length - 1 && <span className="arrow" aria-hidden="true" />}
            </li>
          ))}
        </ol>
      </section>
      <div className="panel table-box">
        <table>
          <thead><tr><th scope="col">Шаг</th><th scope="col">Кто решал</th><th scope="col">Что произошло</th></tr></thead>
          <tbody>{rows.map(([s, who, what]) => <tr key={s}><td className="b">{s}</td><td><span className={`src ${who !== "код" ? "src-ai" : ""}`}>{who}</span></td><td>{what}</td></tr>)}</tbody>
        </table>
      </div>
      <h2 className="h2">По каждой проверке</h2>
      <div className="panel table-box">
        <table>
          <thead><tr><th scope="col">Проверка</th><th scope="col">Решение</th><th scope="col">Итог</th><th scope="col" className="r">Время</th><th scope="col" className="r">Цена</th></tr></thead>
          <tbody>
            {(results.length ? results.map((r) => ({ title: r.title, how: r.state === "not_applicable" ? "пропущена" : r.cached ? "ИИ, из кэша" : r.state === "skipped_budget" ? "не запущена" : "ИИ", state: PART[r.state] ?? r.state, why: r.reason, ms: r.ms, cost: r.costUsd }))
              : code.plan.map((p) => ({ title: p.title, how: p.applicable ? "ждёт запуска" : "пропущена", state: p.applicable ? "—" : "Не применимо", why: p.reason, ms: undefined, cost: undefined })))
              .map((r, k) => (
                <tr key={k}>
                  <td>{r.title}{r.how === "пропущена" && r.why ? <div className="muted small">{humanize(r.why, titleOf)}</div> : null}</td>
                  <td><span className={`src ${r.how.startsWith("ИИ") ? "src-ai" : ""}`}>{r.how}</span></td>
                  <td>{r.state}</td>
                  <td className="r mono">{r.ms != null ? sec(r.ms) : "—"}</td>
                  <td className="r mono">{r.cost != null && r.cost > 0 ? usd(r.cost) : "—"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
