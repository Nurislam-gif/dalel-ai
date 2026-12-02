// Разбор ТЗ на пункты (PLAN §3 п.2). Только код, без ИИ.
// Понимает три вида нумерации:
//   1) «4.1.1. текст» и «[4.1.1] текст» — номер пункта из самого ТЗ;
//   2) «BR-01. текст», «FR-3: текст» — правила с буквенным кодом; «D-01. Заголовок» + текст строкой ниже — раздел «D-01-1»;
//   3) разделы-заголовки «### 2.6. Выполнение перевода» с абзацами без номеров:
//      каждый абзац получает id «2.6-1», «2.6-2»…
// Абзац, который кончается двоеточием, забирает следующий список, пример или код.
// Список без вводной фразы — каждая строка отдельный пункт.
// Строки «1. Открыть раздел» внутри раздела — это список, а не раздел 1.

export type Item = { id: string; section: string; text: string };

const RE_MD_HEADING = /^(#{1,6})\s+(.*)$/;
const RE_BRACKET = /^\[([A-Za-zА-Яа-я]*-?\d+(?:\.\d+)*)\]\s*(.*)$/;
const RE_MULTI = /^(\d+(?:\.\d+)+)\.?\s+(.*)$/; // 4.1.1. / 4.1.1 / 2.1.
const RE_CODE = /^([A-ZА-Я]{1,5}-\d{1,4})[.:)]\s*(.*)$/; // BR-01.
const RE_NUM_PREFIX = /^(\d+(?:\.\d+)*)\.?(?:\s|$)/;
const RE_LIST = /^([-*•]|\d+[.)])\s+/;
const isTableSep = (t: string) => /^\|?[\s|:-]+$/.test(t) && t.includes("--");

function clean(s: string): string {
  return s.replace(/\*\*(.+?)\*\*/g, "$1").trim();
}

// Заголовок: до 8 слов, без знака препинания в конце.
function headingLike(s: string): boolean {
  const w = s.trim().split(/\s+/);
  return w.length > 0 && w.length <= 8 && !/[.!?:;,»)]$/.test(s.trim());
}
function prevText(lines: string[], i: number): string {
  let k = i - 1;
  while (k >= 0 && !clean(lines[k])) k--;
  return k >= 0 ? clean(lines[k]) : "";
}
function nextText(lines: string[], i: number): string {
  let k = i + 1;
  while (k < lines.length && !clean(lines[k])) k++;
  return k < lines.length ? clean(lines[k]) : "";
}

export function parseTz(src: string): Item[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const items: Item[] = [];
  const used = new Map<string, number>();
  let section = "";
  let sectionNo: string | null = null;
  let sectionSeq = 0;
  let paraNo = 0;
  let para: string[] | null = null;

  const push = (id: string, text: string) => {
    text = text.trim();
    if (!text) return;
    const n = (used.get(id) ?? 0) + 1;
    used.set(id, n);
    items.push({ id: n === 1 ? id : `${id}#${n}`, section, text });
  };
  const paraId = () => `${sectionNo ?? `§${sectionSeq}`}-${++paraNo}`;
  const opensList = () => !!para && /:$/.test(para[para.length - 1]);
  const flush = () => {
    if (!para) return;
    const first = para[0];
    if (RE_LIST.test(first) && para.every((l) => RE_LIST.test(l))) {
      for (const l of para) push(paraId(), l.replace(/^[-*•]\s+/, "")); // список без вводной фразы
    } else {
      push(paraId(), para.join("\n"));
    }
    para = null;
  };
  const startSection = (title: string, no?: string) => {
    flush();
    section = title;
    sectionSeq += 1;
    const m = title.match(RE_NUM_PREFIX);
    sectionNo = no ?? (m ? m[1] : null);
    paraNo = 0;
  };

  // «4.1. Основной сценарий», у которого дальше есть «4.1.x», — заголовок, а не пункт.
  const multiIds = new Set<string>();
  for (const raw of lines) {
    const t = clean(raw);
    const m = t.match(RE_MULTI) || t.match(RE_BRACKET);
    if (m) multiIds.add(m[1]);
  }
  const hasChildren = (id: string) => {
    for (const x of multiIds) if (x.startsWith(id + ".")) return true;
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];

    if (/^\s*```/.test(raw)) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      if (opensList()) para!.push(code.join("\n"));
      else {
        flush();
        push(paraId(), code.join("\n"));
      }
      continue;
    }

    const t = clean(raw);
    if (!t) {
      if (opensList()) continue; // «…отображаться:» + пустая строка + список
      flush();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flush();
      continue;
    }

    const h = t.match(RE_MD_HEADING);
    if (h) {
      startSection(clean(h[2]));
      continue;
    }

    if (t.startsWith("|")) {
      if (isTableSep(t)) continue;
      if (i + 1 < lines.length && isTableSep(clean(lines[i + 1]))) continue; // шапка таблицы
      flush();
      const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      push(paraId(), cells.join(" | "));
      continue;
    }

    const b = t.match(RE_BRACKET);
    if (b) {
      flush();
      push(b[1], b[2]);
      continue;
    }
    const mm = t.match(RE_MULTI);
    if (mm) {
      if (hasChildren(mm[1])) {
        startSection(t, mm[1]);
        continue;
      }
      // «1.1. Назначение документа» + абзац ниже (без номеров) — заголовок раздела, абзацы получают «1.1-1», «1.1-2» (M35).
      // Если ниже снова номер или код («FR-01.»), остаётся пунктом, как раньше.
      if (headingLike(mm[2])) {
        const next = nextText(lines, i);
        if (next && !RE_MULTI.test(next) && !RE_CODE.test(next) && !RE_BRACKET.test(next) && !RE_MD_HEADING.test(next) && !next.startsWith("|")) {
          startSection(t, mm[1]);
          continue;
        }
      }
      flush();
      push(mm[1], mm[2]);
      continue;
    }
    const c = t.match(RE_CODE);
    if (c) {
      // «D-01. Изоляция данных» без точки в конце, а текст правила — на следующей строке: это заголовок,
      // абзацы под ним получают id «D-01-1», «D-01-2» (как у «### 2.6.»). «BR-01. Перевод доступен…» — пункт.
      let k = i + 1;
      while (k < lines.length && !clean(lines[k])) k++; // заголовок может отделять пустая строка («D-15. Срок хранения»)
      const next = k < lines.length ? clean(lines[k]) : "";
      if (!/[.!?:;»)]$/.test(c[2]) && next && !RE_CODE.test(next) && !RE_MD_HEADING.test(next)) {
        startSection(t, c[1]);
        continue;
      }
      flush();
      push(c[1], c[2]);
      continue;
    }

    // «1. Общие сведения» / «2. Цели и границы проекта» — раздел верхнего уровня, а не пункт списка (M35):
    // короткий заголовок с заглавной буквы без точки в конце, и следующая строка — не продолжение нумерованного списка.
    const top = t.match(/^(\d{1,2})\.\s+(.*)$/);
    if (top && headingLike(top[2]) && /^\p{Lu}/u.test(top[2]) && !opensList()) {
      const next = nextText(lines, i);
      // Продолжение нумерованного списка — «3.» сразу после «2.»; маркированный список или новый список с «1.» — содержимое раздела.
      const nn = next.match(/^(\d+)[.)]\s/), pp = prevText(lines, i).match(/^(\d+)[.)]\s/);
      if (next && !(nn && +nn[1] === +top[1] + 1) && !(pp && +pp[1] === +top[1] - 1 && !/[.!?:;»)]$/.test(prevText(lines, i)))) {
        startSection(t, top[1]);
        continue;
      }
    }

    const isList = RE_LIST.test(t);
    if (!para) {
      para = [t];
      continue;
    }
    const last = para[para.length - 1];
    if (isList) {
      if (RE_LIST.test(last) || opensList()) para.push(t);
      else {
        flush();
        para = [t];
      }
      continue;
    }
    if (opensList()) {
      para.push(t); // «Пример:» + сам пример
      continue;
    }
    if (RE_LIST.test(last) || /[.!?»;]$/.test(last)) {
      flush();
      para = [t];
    } else {
      para[para.length - 1] = last + " " + t; // перенос строки внутри абзаца
    }
  }
  flush();
  return items;
}

// Формат для промпта: «[4.2.1] текст» (docs/PROMPTS-and-SCHEMAS.md §1).
export function formatForPrompt(items: Item[]): string {
  return items.map((i) => `[${i.id}] ${i.text}`).join("\n");
}
