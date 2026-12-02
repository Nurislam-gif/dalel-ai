"use client";
// Экран 3 «Вопросы» (PLAN §6): 5 блокирующих крупно, остальные вкладками по адресатам. Разбор: принять / изменить / убрать.
import { useState } from "react";
import type { Item } from "@/lib/parse.ts";
import { ADDRESSEES, REMOVE_REASONS, parseItemIds, type Decision, type OwnQuestion, type RemoveReason } from "@/lib/decisions.ts";
import { STATE_LABEL, elementsOf } from "@/lib/answer.ts";
import { PART, SEV, cardType, cleanQuote, isAi, sourceLabel, usd, type Card } from "./shared.ts";

export type OnDecide = (key: string, d: Decision | null) => void;
// Проверка ответа: один платный вызов ИИ на нажатие. clear — убрать ответ, вопрос снова открыт.
export type OnAnswer = { check: (c: Card, answer: string, by: string) => Promise<string | null>; clear: (key: string) => void };
export type OnOwn = { add: (q: Omit<OwnQuestion, "id">) => void; edit: (id: string, text: string) => void; remove: (id: string) => void };

export function TypeTag({ c }: { c: Card }) {
  const t = cardType(c);
  return <span className={`ttag t-${t.type}`}>{t.label}</span>;
}
export function SourceTag({ c }: { c: Card }) {
  return <span className={`src ${isAi(c) ? "src-ai" : ""}`}>{sourceLabel(c)}</span>;
}

// «Добавить свой вопрос» (PLAN §6 экран 3): текст, адресат, пункты, важность.
export function AddOwn({ items, onOwn }: { items: Item[]; onOwn: OnOwn }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(""), [to, setTo] = useState(ADDRESSEES[0]), [ids, setIds] = useState(""), [sev, setSev] = useState<Card["severity"]>("high");
  const parsed = parseItemIds(ids, items.map((i) => i.id));
  if (!open) return <button className="btn ghost" onClick={() => setOpen(true)}>Добавить свой вопрос</button>;
  return (
    <div className="panel own-form appear">
      <label className="lbl" htmlFor="own-q">Свой вопрос</label>
      <textarea id="own-q" className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Вопрос адресату…" />
      <div className="row">
        <label className="lbl">Кому <select className="field-s" value={to} onChange={(e) => setTo(e.target.value)}>{ADDRESSEES.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="lbl">Пункты <input className="field-s" value={ids} onChange={(e) => setIds(e.target.value)} placeholder="1.3, 4.2.1" /></label>
        <label className="lbl">Важность <select className="field-s" value={sev} onChange={(e) => setSev(e.target.value as Card["severity"])}>
          {(["critical", "high", "medium"] as const).map((v) => <option key={v} value={v}>{SEV[v]}</option>)}
        </select></label>
      </div>
      {parsed.unknown.length > 0 && <p className="muted small">Таких пунктов нет в ТЗ, не сохраню: {parsed.unknown.join(", ")}</p>}
      <div className="row">
        <button className="btn" disabled={!q.trim()} onClick={() => { onOwn.add({ text: q, to, itemIds: parsed.ids, severity: sev }); setQ(""); setIds(""); setOpen(false); }}>Добавить</button>
        <button className="btn ghost" onClick={() => setOpen(false)}>Отмена</button>
      </div>
    </div>
  );
}

// Принять / изменить вопрос / убрать с причиной (PLAN §6 экран 2).
function Actions({ c, onDecide, onOwn }: { c: Card; onDecide: OnDecide; onOwn: OnOwn }) {
  const [mode, setMode] = useState<"none" | "edit" | "remove">("none");
  const [draft, setDraft] = useState(c.question);
  const edit = (save: () => void) => (
    <div className="actions">
      <textarea className="field" aria-label="Текст вопроса" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button className="btn sm" disabled={!draft.trim()} onClick={() => { save(); setMode("none"); }}>{c.kind === "own" ? "Сохранить" : "Сохранить и принять"}</button>
      <button className="btn ghost sm" onClick={() => setMode("none")}>Отмена</button>
    </div>
  );
  if (c.kind === "own") {
    return mode === "edit" ? edit(() => onOwn.edit(c.key, draft)) : (
      <div className="actions">
        <button className="btn ghost sm" onClick={() => { setDraft(c.question); setMode("edit"); }}>Изменить</button>
        <button className="btn ghost sm" onClick={() => onOwn.remove(c.key)}>Удалить</button>
      </div>
    );
  }
  if (mode === "edit") return edit(() => onDecide(c.key, { state: "accepted", question: draft }));
  if (c.decision?.state === "accepted") {
    return (
      <div className="actions">
        <span className="pill ok">принято</span>
        {c.edited && <span className="muted small">вопрос изменён аналитиком</span>}
        <button className="btn ghost sm" onClick={() => { setDraft(c.question); setMode("edit"); }}>Изменить вопрос</button>
        <button className="btn ghost sm" onClick={() => onDecide(c.key, null)}>Отменить решение</button>
      </div>
    );
  }
  if (mode === "remove") {
    return (
      <div className="actions">
        <span className="muted small">Причина:</span>
        {(Object.keys(REMOVE_REASONS) as RemoveReason[]).map((r) => (
          <button key={r} className="btn ghost sm" onClick={() => { onDecide(c.key, { state: "removed", reason: r }); setMode("none"); }}>{REMOVE_REASONS[r]}</button>
        ))}
        <button className="btn ghost sm" onClick={() => setMode("none")}>Отмена</button>
      </div>
    );
  }
  return (
    <div className="actions">
      <button className="btn ghost sm" onClick={() => onDecide(c.key, { state: "accepted" })}>Принять</button>
      <button className="btn ghost sm" onClick={() => { setDraft(c.question); setMode("edit"); }}>Изменить вопрос</button>
      <button className="btn ghost sm" onClick={() => setMode("remove")}>Убрать…</button>
    </div>
  );
}

// Ответ адресата (цикл ответа): вставить ответ, указать кто ответил, «Проверить ответ».
// Статус ставит код по отметкам ИИ: закрыт / частичный / расходится с ТЗ / ответил не тот адресат.
function AnswerBox({ c, onAnswer, open, setOpen }: { c: Card; onAnswer: OnAnswer; open: boolean; setOpen: (v: boolean) => void }) {
  const a = c.answer;
  const [draft, setDraft] = useState(a?.answer ?? ""), [by, setBy] = useState(a?.by ?? c.to);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const who = [c.to, ...ADDRESSEES.filter((x) => x !== c.to)];
  const submit = async () => {
    setBusy(true); setErr(null);
    const e = await onAnswer.check(c, draft, by);
    setBusy(false);
    if (e) setErr(e); else setOpen(false);
  };
  if (open) {
    return (
      <div className="answer-form appear">
        <label className="lbl" htmlFor={`ans-${c.key}`}>Ответ адресата</label>
        <textarea id={`ans-${c.key}`} className="field" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Вставьте ответ из письма или чата…" />
        <div className="row">
          <label className="lbl">Кто ответил <select className="field-s" value={by} onChange={(e) => setBy(e.target.value)}>{who.map((x) => <option key={x}>{x}</option>)}</select></label>
          <button className="btn sm" disabled={!draft.trim() || busy} onClick={submit}>{busy ? "Проверяю ответ…" : "Проверить ответ"}</button>
          <button className="btn ghost sm" disabled={busy} onClick={() => setOpen(false)}>Отмена</button>
          <span className="muted small">один вызов ИИ, около $0,005</span>
        </div>
        {err && <p className="banner t-contra">Ответ не проверен: {err}</p>}
      </div>
    );
  }
  if (!a) return null; // кнопка «Вставить ответ» стоит в ряду действий карточки
  const left = a.elements.filter((e) => !e.covered);
  return (
    <div className={`answer st-${a.state}`}>
      <div className="row-between">
        <span><span className={`pill ans-${a.state}`}>{STATE_LABEL[a.state]}</span> <span className="muted small">ответ: {a.by}{a.cached ? " · из кэша" : ` · ${usd(a.costUsd)}`}</span></span>
        <span>
          <button className="btn ghost sm" onClick={() => { setDraft(a.answer); setBy(a.by); setOpen(true); }}>Изменить ответ</button>
          <button className="btn ghost sm" onClick={() => onAnswer.clear(c.key)}>Убрать ответ</button>
        </span>
      </div>
      <blockquote className="quote answer-text">{a.answer}</blockquote>
      {a.error && <p className="banner t-contra">ИИ не ответил ({a.error}), вопрос остаётся открытым. Можно проверить ещё раз.</p>}
      {a.state === "answered_without_authority" && <p className="banner t-vague">Ответил {a.by}, а вопрос адресован {a.to}. Вопрос не закрыт, пока {a.to} не подтвердит.</p>}
      {a.conflicts.map((k, i) => (
        <p key={i} className="banner t-contra">Ответ расходится с пунктом <span className="mono">{k.itemId}</span>: в ответе «{k.answerQuote}», в ТЗ «{k.tzQuote}». {k.why} Нужно согласовать и поправить ТЗ, а не заменять молча.</p>
      ))}
      {left.length > 0 && a.state !== "conflicts_tz" && !a.error && (
        <p className="small"><b>Уточнить у {a.to}:</b> {left.map((e) => e.element).join("; ")}.</p>
      )}
    </div>
  );
}

// Полная карточка вопроса. big — блокирующий: крупнее, «что должно быть в ответе» справа.
export function QCard({ c, onDecide, onOwn, onAnswer, titleOf, big }: { c: Card; onDecide: OnDecide; onOwn: OnOwn; onAnswer?: OnAnswer; titleOf: (id: string) => string; big?: boolean }) {
  const t = cardType(c);
  const [ansOpen, setAnsOpen] = useState(false);
  const els = c.answer?.elements ?? [];
  const expect = c.missing.length ? c.missing : c.answer ? elementsOf([]) : [];
  const shownParts = c.parts?.filter((p) => p.quote || p.state !== "not_found") ?? [];
  const quote = c.quotes[0];
  return (
    <article className={`qcard appear t-${t.type} ${big ? "big" : ""}`}>
      <header className="qhead">
        <span className="to-chip">{c.to}</span>
        {c.itemIds.length > 0 && <span className="mono muted">{c.itemIds.join(", ")}</span>}
        <span className="sevword">{SEV[c.severity]}</span>
        <TypeTag c={c} />
        <span className="muted small">{c.title}</span>
        <span className="push"><SourceTag c={c} /></span>
      </header>
      <h3 className="qtext">{c.question}</h3>
      <div className="qbody">
        <div className="qmain">
          {c.kind !== "own" && (
            <>
              <p className="lbl">Почему спрашиваем</p>
              <p className="why">{c.why}</p>
            </>
          )}
          {quote && <blockquote className="quote"><span className="mono muted">{quote.itemId}</span> «{cleanQuote(quote.quote)}»</blockquote>}
          {c.textNotes.length > 0 && <p className="muted small">Ещё по этому месту: {c.textNotes.join(" · ")}</p>}
          {c.merged.length > 0 && <p className="muted small">Сюда слита проверка: {c.merged.map(titleOf).join(", ")}</p>}
          {(c.quotes.length > 1 || shownParts.length > 0) && (
            <details className="more">
              <summary>{shownParts.length ? "Все цитаты и как проверял" : "Все цитаты"}</summary>
              {c.quotes.slice(1).map((q, k) => <blockquote className="quote" key={k}><span className="mono muted">{q.itemId}</span> «{cleanQuote(q.quote)}»</blockquote>)}
              {shownParts.map((p, k) => (
                <div className={`part st-${p.state}`} key={k}>
                  <b>{PART[p.state] ?? p.state}</b> · {p.part}{p.itemId ? <span className="mono muted"> · {p.itemId}</span> : null}
                  <div className="muted small">{p.why}</div>
                </div>
              ))}
            </details>
          )}
          <div className="act-row">
            <Actions c={c} onDecide={onDecide} onOwn={onOwn} />
            {onAnswer && !c.answer && !ansOpen && <button className="btn sm answer-btn" onClick={() => setAnsOpen(true)}>Вставить ответ</button>}
          </div>
          {onAnswer && <AnswerBox c={c} onAnswer={onAnswer} open={ansOpen} setOpen={setAnsOpen} />}
        </div>
        {expect.length > 0 && (
          <div className="expect">
            <p className="lbl">Что должно быть в ответе{els.length ? ` · раскрыто ${els.filter((e) => e.covered).length} из ${els.length}` : ""}</p>
            <ul>
              {expect.map((m, k) => {
                const e = els[k];
                return (
                  <li key={k} className={e?.covered ? "done" : ""}>
                    {e?.covered
                      ? <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="4" fill="#1F9D6B" /><path d="M4.5 8.2l2.3 2.3 4.7-4.9" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      : <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="4" fill="none" stroke="#3A4660" strokeWidth="1.5" /></svg>}
                    <span>
                      <span className="el">{m}</span>
                      {e?.covered && e.quote && <span className="muted small el-quote">«{e.quote}»</span>}
                      {e && !e.covered && <span className="muted small el-quote">{e.why}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </article>
  );
}

export function QuestionsScreen({ cards, removed, answered, removedShare, items, onDecide, onOwn, onAnswer, titleOf }: {
  cards: Card[]; removed: Card[]; answered: Card[]; removedShare: string; items: Item[]; onDecide: OnDecide; onOwn: OnOwn; onAnswer: OnAnswer; titleOf: (id: string) => string;
}) {
  const blocking = cards.filter((c) => c.blocking);
  const rest = cards.filter((c) => !c.blocking && !c.project);
  const project = cards.filter((c) => c.project);
  const tos = [...ADDRESSEES.filter((a) => rest.some((c) => c.to === a)), ...new Set(rest.map((c) => c.to).filter((t) => !ADDRESSEES.includes(t)))];
  const [tab, setTab] = useState<string | null>(null);
  const cur = tab && tos.includes(tab) ? tab : tos[0];
  const accepted = blocking.filter((c) => c.decision?.state === "accepted").length;
  const waiting = cards.filter((c) => c.answer).length;
  return (
    <section>
      <div className="split-head">
        <div>
          <h1 className="h1">Блокирующие вопросы</h1>
          <p className="muted">Без ответа на них ТЗ не готово к согласованию</p>
        </div>
        {blocking.length > 0 && (
          <div className="progress">
            <div className="row-between"><span>Принято</span><span className="mono">{accepted} из {blocking.length}</span></div>
            <div className="bar"><div style={{ width: `${(accepted / blocking.length) * 100}%` }} /></div>
          </div>
        )}
        {(answered.length > 0 || waiting > 0) && (
          <div className="progress">
            <div className="row-between"><span>Закрыто ответами</span><span className="mono">{answered.length} из {answered.length + cards.length}</span></div>
            <div className="bar ok"><div style={{ width: `${(answered.length / (answered.length + cards.length)) * 100}%` }} /></div>
            {waiting > 0 && <p className="muted small">ещё {waiting} с ответом, но не закрыты</p>}
          </div>
        )}
      </div>
      <div className="stack">
        {blocking.length === 0 && <p className="muted">Блокирующих вопросов нет.</p>}
        {blocking.map((c) => <QCard key={c.key} c={c} big onDecide={onDecide} onOwn={onOwn} onAnswer={onAnswer} titleOf={titleOf} />)}
      </div>

      <div className="split-head" style={{ marginTop: 48 }}>
        <h2 className="h2">Остальные вопросы · {rest.length}</h2>
        <AddOwn items={items} onOwn={onOwn} />
      </div>
      <div role="tablist" aria-label="Адресаты" className="tabs small-tabs">
        {tos.map((to) => (
          <button key={to} role="tab" aria-selected={to === cur} className={`tab ${to === cur ? "on" : ""}`} onClick={() => setTab(to)}>
            {to} <span className="muted">{rest.filter((c) => c.to === to).length}</span>
          </button>
        ))}
      </div>
      <div className="stack">
        {rest.filter((c) => c.to === cur).map((c) => <QCard key={c.key} c={c} onDecide={onDecide} onOwn={onOwn} onAnswer={onAnswer} titleOf={titleOf} />)}
      </div>

      {project.length > 0 && (
        <details className="panel fold">
          <summary>Вопросы о проекте, не дефекты ТЗ · {project.length} <span className="muted">на вердикт не влияют</span></summary>
          <div className="stack">{project.map((c) => <QCard key={c.key} c={c} onDecide={onDecide} onOwn={onOwn} onAnswer={onAnswer} titleOf={titleOf} />)}</div>
        </details>
      )}
      {answered.length > 0 && (
        <details className="panel fold">
          <summary>Закрыто ответами · {answered.length} <span className="muted">в счётчики и вердикт не входят</span></summary>
          <div className="stack">{answered.map((c) => <QCard key={c.key} c={c} onDecide={onDecide} onOwn={onOwn} onAnswer={onAnswer} titleOf={titleOf} />)}</div>
        </details>
      )}
      {removed.length > 0 && (
        <details className="panel fold">
          <summary>Убрано: {removedShare} <span className="muted">в счётчики и вердикт не входят</span></summary>
          {removed.map((c) => (
            <div key={c.key} className="removed">
              <span>{c.title}</span>
              <span className="muted small">{c.decision?.state === "removed" ? REMOVE_REASONS[c.decision.reason] : ""}</span>
              <button className="btn ghost sm" onClick={() => onDecide(c.key, null)}>Вернуть</button>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
