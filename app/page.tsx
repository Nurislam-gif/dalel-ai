"use client";
// Dalel AI: четыре экрана одной страницы (PLAN §6, макет v2 от 19.11): Ввод · Отчёт · Вопросы · Как работал агент.
import { useEffect, useMemo, useState } from "react";
import { parseTz } from "@/lib/parse.ts";
import { runTextRules } from "@/lib/text-rules.ts";
import vagueWords from "@/packs/vague-words.json";
import textRules from "@/packs/text-rules.json";
import generalPack from "@/packs/general.json";
import fintechPack from "@/packs/fintech.json";
import { nonFintechWarning, planChecks, type Check, type Domain, type Pack } from "@/lib/applicability.ts";
import { applyDecisions, decisionsKey, ownCard, type Answers, type Decisions, type OwnQuestion } from "@/lib/decisions.ts";
import { plural, sec, type Card, type CodeView, type Run, type StoredAnswer } from "./ui/shared.ts";
import { QuestionsScreen, type OnAnswer, type OnDecide, type OnOwn } from "./ui/questions.tsx";
import { ReportScreen, AgentScreen } from "./ui/report.tsx";
import { Backdrop } from "./ui/backdrop.tsx";
import type { CheckResponse } from "@/lib/response.ts";
import { MAX_DOCX_BYTES } from "@/lib/docx-limit.ts";
import type { DocxImages } from "@/lib/docx.ts";

const GENERAL = generalPack as unknown as Pack, FINTECH = fintechPack as unknown as Pack;
const CHECKS: Check[] = [...GENERAL.checks, ...FINTECH.checks];
// Круг согласования на экране ввода: сколько проверок задаёт вопросы каждой роли (считается из packs, не вписано руками).
const ROLES: [string, string][] = [["Бизнес", "что решить и кто утверждает"], ["ИТ", "сбои, повторы, интеграции"], ["ИБ", "доступ, данные, журнал"], ["Комплаенс", "ПОД/ФТ, нормы, договоры"], ["Риски", "лимиты, мошенничество"], ["QA", "приёмка и критерии"]];
const ROLE_COUNT = new Map<string, number>();
for (const c of CHECKS) ROLE_COUNT.set(c.to, (ROLE_COUNT.get(c.to) ?? 0) + 1);

function load<T>(key: string, empty: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : empty; } catch { return empty; }
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* браузер не даёт хранить: решения живут до перезагрузки */ }
}
const ownKey = (text: string) => `${decisionsKey(text)}:own`;
const answersKey = (text: string) => `${decisionsKey(text)}:answers`;

type Tab = "input" | "report" | "questions" | "agent";
const TABS: [Tab, string][] = [["input", "Ввод"], ["report", "Отчёт"], ["questions", "Вопросы"], ["agent", "Как работал агент"]];
// Лента шагов на экране ввода. Первые три — код в браузере, мгновенно; «Проверки» идут, пока сервер не ответит.
const STEPS: [string, string][] = [["Разбор", "код"], ["Правила", "код"], ["Применимость", "код"], ["Проверки", "ИИ"], ["Противоречия", "код + ИИ"], ["Вопросы", "код"]];

export default function Home() {
  const [text, setText] = useState("");
  const [tab, setTab] = useState<Tab>("input");
  const [code, setCode] = useState<CodeView | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState<{ t0: number; plan: number } | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Decisions>({});
  const [own, setOwn] = useState<OwnQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, StoredAnswer>>({});
  // Демо-режим: текст, для которого показан сохранённый прогон (demo/p2p.json). Изменили текст — это уже не пример.
  const [demoText, setDemoText] = useState<string | null>(null);
  // Загрузка .docx: имя файла и что сказать под полем (ошибка или «номера Word не перенесены»).
  const [file, setFile] = useState<{ name: string; note: string; bad?: boolean; full?: string; kazakhLines?: number; images?: DocxImages } | null>(null);
  // Изображения файла, по тексту которого сделан текущий отчёт (запоминаются при «Проверить ТЗ»). Содержимое не анализировалось.
  const [runImages, setRunImages] = useState<DocxImages | null>(null);

  // Живой счётчик под полем. Отрасль одна — финтех (Nur 02.12): финтех-проверки всегда включены, переключателя нет.
  const live = useMemo(() => { const items = parseTz(text); return { items, sections: new Set(items.map((i) => i.section)).size }; }, [text]);
  const domain: Domain = "fintech";
  // Предупреждение до проверки (Nur 03.12): мало денежных слов → «похоже, не финтех». Проверки не выключаются.
  const notFintech = useMemo(() => nonFintechWarning(live.items, FINTECH), [live.items]);
  const [askFintech, setAskFintech] = useState(false);
  useEffect(() => setAskFintech(false), [text]);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(t);
  }, [busy]);

  const codeFor = (items: CodeView["items"], d: Domain) => {
    const r = runTextRules(items, vagueWords as never, textRules as never);
    const plan = planChecks(items, d, GENERAL, FINTECH);
    setCode({ items, hits: r.hits, suspicious: r.suspicious, plan });
    return plan;
  };
  // Ответ сервера (или сохранённый прогон) → состояние страницы, решения и ответы из браузера для этого текста.
  // Демо (demo/p2p.json) сохранено до 03.12 и метрик не содержит, поэтому metrics здесь необязательное.
  type SavedResponse = Omit<CheckResponse, "metrics"> & { metrics?: CheckResponse["metrics"] };
  const accept = (j: SavedResponse, forText: string, ms: number) => {
    setRun({ results: j.results as never, model: j.model, costUsd: j.costUsd, stopped: j.stoppedByBudget, maxUsd: j.maxUsd, summary: j.summary, combos: j.combos, contradictions: j.contradictions, uncovered: j.uncovered, cards: j.cards, hits: j.hits, ms, metrics: j.metrics ?? null });
    setDecisions(load<Decisions>(decisionsKey(forText), {}));
    setOwn(load<OwnQuestion[]>(ownKey(forText), []));
    setAnswers(load<Record<string, StoredAnswer>>(answersKey(forText), {}));
  };

  // Пример без ИИ: тестовое ТЗ A и его сохранённый прогон. Файл грузится только по нажатию.
  const showDemo = async () => {
    setError(null);
    try {
      const d = (await import("@/demo/p2p.json")).default as { text: string; domain: Domain; response: SavedResponse };
      setText(d.text); setFile(null); setRunImages(null);
      codeFor(parseTz(d.text), d.domain);
      accept(d.response, d.text, 0);
      setDemoText(d.text);
      setTimeout(() => setTab("report"), 300);
    } catch (e) {
      setError(`пример не загрузился: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // .docx → текст на сервере (/api/docx, без ИИ) → то же поле, что и при вставке руками.
  const loadDocx = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.docx$/i.test(f.name)) return setFile({ name: f.name, note: "нужен .docx (PDF и старый .doc не поддерживаются: сохраните в Word как .docx)", bad: true });
    if (f.size > MAX_DOCX_BYTES) return setFile({ name: f.name, note: "файл больше 4 МБ", bad: true });
    setFile({ name: f.name, note: "читаю…" });
    try {
      const fd = new FormData();
      fd.append("file", f);
      const resp = await fetch("/api/docx", { method: "POST", body: fd });
      const j = (await resp.json().catch(() => ({}))) as { text?: string; numbered?: number; tables?: number; kazakhLines?: number; full?: string; images?: DocxImages; error?: string };
      if (!resp.ok || !j.text) throw new Error(j.error ?? `ошибка ${resp.status}`);
      setText(j.text); setRun(null); setError(null); setDemoText(null); setRunImages(null);
      const img = j.images?.count ?? 0;
      const notes = [j.tables ? `${j.tables} ${plural(j.tables, "таблица", "таблицы", "таблиц")} → строки «| … |»` : "", j.numbered ? `автономера Word (${j.numbered}) не перенесены, цитаты от этого не меняются` : "",
        img ? `${img} ${plural(img, "изображение", "изображения", "изображений")}: содержимое не проверяется` : ""].filter(Boolean);
      setFile({ name: f.name, note: `текст загружен, проверьте его в поле${notes.length ? ` · ${notes.join(" · ")}` : ""}`, full: j.full, kazakhLines: j.kazakhLines, images: j.images });
    } catch (e) {
      setFile({ name: f.name, note: e instanceof Error ? e.message : String(e), bad: true });
    }
  };

  const start = async (force = false) => {
    if (notFintech && !force) return setAskFintech(true);
    setAskFintech(false);
    const plan = codeFor(live.items, domain);
    setRun(null); setError(null); setDemoText(null);
    setRunImages(file && !file.bad && file.images?.count ? file.images : null);
    const t0 = performance.now();
    setBusy({ t0, plan: plan.filter((p) => p.applicable).length }); setNow(t0);
    try {
      const resp = await fetch("/api/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, domain }) });
      const j = await resp.json();
      if (!resp.ok) throw new Error(j.error ?? `ошибка ${resp.status}`);
      accept(j, text, performance.now() - t0);
      setTimeout(() => setTab("report"), 700);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const onDecide: OnDecide = (key, d) => setDecisions((prev) => {
    const next = { ...prev };
    if (d) next[key] = d; else delete next[key];
    save(decisionsKey(text), next);
    return next;
  });
  const changeOwn = (f: (prev: OwnQuestion[]) => OwnQuestion[]) => setOwn((prev) => { const next = f(prev); save(ownKey(text), next); return next; });
  const onOwn: OnOwn = {
    add: (q) => changeOwn((prev) => [...prev, { ...q, text: q.text.trim(), id: `own-${Date.now().toString(36)}` }]),
    edit: (id, t) => changeOwn((prev) => prev.map((q) => (q.id === id ? { ...q, text: t.trim() } : q))),
    remove: (id) => changeOwn((prev) => prev.filter((q) => q.id !== id)),
  };
  const changeAnswers = (f: (prev: Record<string, StoredAnswer>) => Record<string, StoredAnswer>) =>
    setAnswers((prev) => { const next = f(prev); save(answersKey(text), next); return next; });
  // Один платный вызов на нажатие «Проверить ответ». Возвращает текст ошибки или null.
  const onAnswer: OnAnswer = {
    check: async (c, answer, by) => {
      try {
        const resp = await fetch("/api/answer", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, question: c.question, to: c.to, by, expected: c.missing, itemIds: c.itemIds, answer }) });
        const j = await resp.json();
        if (!resp.ok) return j.error ?? `ошибка ${resp.status}`;
        changeAnswers((prev) => ({ ...prev, [c.key]: j as StoredAnswer }));
        return null;
      } catch (e) { return e instanceof Error ? e.message : String(e); }
    },
    clear: (key) => changeAnswers((prev) => { const next = { ...prev }; delete next[key]; return next; }),
  };

  const applied = run && code ? applyDecisions(
    { rows: run.results as never, checks: CHECKS, hits: run.hits, combos: run.combos as never, cards: run.cards as never, full: !!run.summary,
      own: own.map((q) => ownCard(q, new Map(code.items.map((i) => [i.id, i.text])))) },
    decisions, answers as Answers,
  ) : null;
  const cards = (applied?.cards ?? []) as unknown as Card[];
  const removed = (applied?.removed ?? []) as unknown as Card[];
  const answered = (applied?.answered ?? []) as unknown as Card[];
  const titleOf = (id: string) => run?.results.find((r) => r.checkId === id)?.title ?? id;

  // Состояние ленты: -1 — не запускали, 3 — идут проверки, 6 — готово.
  const stage = busy ? 3 : run ? 6 : error ? 3 : -1;
  const elapsed = busy ? now - busy.t0 : 0;
  const isDemo = !!run && demoText === text;

  return (
    <div className="app">
      <Backdrop />
      <div className="wrap">
        <nav className="topnav" aria-label="Экраны">
          <span className="brand">Dalel AI</span>
          {TABS.map(([k, label]) => (
            <button key={k} className={`navtab ${tab === k ? "on" : ""}`} aria-current={tab === k ? "page" : undefined}
              disabled={k !== "input" && k !== "agent" && !run} onClick={() => setTab(k)}>{label}</button>
          ))}
          {run && <span className="navnote muted small">{isDemo ? "Пример: сохранённый прогон, ИИ не вызывался · " : ""}Финтех и общие проверки · {run.model}</span>}
        </nav>

        {tab === "input" && (
          <div className="hero">
            <section className="hero-left">
              <p className="only-fintech">Только для финтех-ТЗ<span>платежи · переводы · карты · кредиты · счета</span></p>
              <h1 className="display">Чего не хватает в ТЗ — и кого спросить</h1>
              <p className="lead">Находит, о чём круг согласования спросит в финтех-ТЗ: повторы и двойные списания, сбои, отказы, аудит, ПОД/ФТ. Отмечает размытые формулировки. Готовит вопросы адресатам с дословной цитатой. <b className="t-vague tt">ТЗ из других областей проверяются неточно.</b></p>
              <ul className="points">
                <li><span className="mono">01</span>Каждая цитата сверена с текстом кодом, а не на слово ИИ</li>
                <li><span className="mono">02</span>Показывает, что проверить не смог и почему</li>
                <li><span className="mono">03</span>Инструкции, спрятанные в ТЗ, не выполняет</li>
              </ul>
              <div className="roles">
                <p className="lbl">Проверяет за весь круг согласования · {GENERAL.checks.length} общих и {FINTECH.checks.length} финтех-проверок</p>
                <div className="role-grid">
                  {ROLES.map(([role, about]) => (
                    <div key={role} className="role">
                      <div className="row-between"><b>{role}</b><span className="mono muted">{ROLE_COUNT.get(role) ?? 0}</span></div>
                      <span className="muted small">{about}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
            <section className="panel hero-right">
              <div className="row-between">
                <label className="lbl" htmlFor="tz">Текст ТЗ</label>
                <label className={`linkbtn small ${busy ? "off" : ""}`} title="Word .docx до 4 МБ. Текст попадёт в поле ниже, его можно поправить перед проверкой">
                  Загрузить .docx
                  <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden disabled={!!busy}
                    onChange={(e) => { loadDocx(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
              </div>
              {file && <p className={`small ${file.bad ? "t-contra tt" : "muted"}`}><span className="mono">{file.name}</span>: {file.note}
                {file.full && <>{" · "}казахская часть ({file.kazakhLines} {plural(file.kazakhLines ?? 0, "строка", "строки", "строк")}) убрана{" "}
                  <button className="linkbtn" disabled={!!busy} onClick={() => { setText(file.full!); setRun(null); setFile({ ...file, full: undefined, note: "текст загружен целиком, с казахской частью" }); }}>вернуть</button></>}
              </p>}
              <textarea id="tz" className="field tzfield" value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value.trim()) setFile(null); }} placeholder="Вставьте текст ТЗ…" />
              <p className="muted small">
                <span className="mono hi">{live.items.length}</span> {plural(live.items.length, "пункт", "пункта", "пунктов")} · <span className="mono hi">{live.sections}</span> {plural(live.sections, "раздел", "раздела", "разделов")} распознано
              </p>
              <div className="row-between">
                <span />
                <span className="row-gap">
                  <button className="linkbtn" disabled={!!busy} onClick={showDemo} title="Тестовое ТЗ и его сохранённый прогон, без вызова ИИ">Пример без ИИ</button>
                  <button className="btn big" disabled={!live.items.length || !!busy} onClick={() => start()}>{busy ? "Проверяю…" : run ? "Проверить ещё раз" : "Проверить ТЗ"}</button>
                </span>
              </div>
              {askFintech && !busy && <div className="banner t-vague" role="alertdialog" aria-label="Похоже, это не финтех-ТЗ">
                <p>Похоже, это не финтех-ТЗ: в тексте почти нет слов о платежах, переводах, счетах. Dalel проверяет финтех-ТЗ — результат будет неточным, финтех-вопросы могут быть не к месту.</p>
                <span className="row-gap">
                  <button className="btn" onClick={() => start(true)}>Всё равно проверить</button>
                  <button className="btn ghost" onClick={() => setAskFintech(false)}>Отмена</button>
                </span>
              </div>}
              <div className="ribbon">
                <div className="row-between muted small">
                  <span>Ход проверки</span>
                  <span>{busy ? `идёт ${sec(elapsed)}` : run ? <button className="linkbtn" onClick={() => setTab("report")}>{isDemo ? "пример загружен" : `готово за ${sec(run.ms)}`} · открыть отчёт</button> : error ? "ошибка" : "нажмите «Проверить ТЗ»"}</span>
                </div>
                <ol className="steps">
                  {STEPS.map(([label, who], i) => {
                    const st = i < stage ? "done" : i === stage ? "now" : "wait";
                    return (
                      <li key={label} className={`step appear ${st}`}>
                        <span className={`src ${who !== "код" ? "src-ai" : ""}`}>{who}</span>
                        <b>{label}{i === 3 && busy ? ` · ${busy.plan}` : ""}</b>
                        <span className={`muted small ${st === "now" && busy ? "live" : ""}`}>{st === "done" ? "готово" : st === "now" ? (error ? "ошибка" : "идёт") : "ждёт"}</span>
                      </li>
                    );
                  })}
                </ol>
                {error && <p className="banner t-contra">ИИ: {error}</p>}
              </div>
            </section>
          </div>
        )}

        {tab === "report" && run && code && (
          <ReportScreen run={run} code={code} summary={(applied?.summary ?? null) as never} cards={cards} images={runImages}
            onDecide={onDecide} onOwn={onOwn} titleOf={titleOf} goQuestions={() => setTab("questions")} />
        )}
        {tab === "questions" && run && code && (
          <QuestionsScreen cards={cards} removed={removed} answered={answered} removedShare={applied?.removedShare ?? ""} items={code.items}
            onDecide={onDecide} onOwn={onOwn} onAnswer={onAnswer} titleOf={titleOf} />
        )}
        {tab === "agent" && (
          code ? <AgentScreen run={run} code={code} summary={(applied?.summary ?? null) as never} cards={cards} />
            : <p className="muted" style={{ marginTop: 32 }}>Здесь появится журнал после первой проверки.</p>
        )}
      </div>
    </div>
  );
}
