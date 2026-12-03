// Текст из .docx без ИИ и без библиотек (решение 30.11: DOCX да, PDF нет — PDF ломает дословные цитаты).
// Дальше текст идёт тем же путём, что и вставленный руками: поле ввода → parseTz → проверки.
// Что делаем с Word:
//   - абзац = строка; разрыв строки внутри абзаца = перенос строки; табуляция = пробел;
//   - автонумерация Word (numPr + numbering.xml) по умолчанию НЕ ставится: замер 30.11 на K8 — без номеров текст
//     совпадает с ручной вставкой до пробелов; с номерами parse.ts относит абзацы после списка «2.10.» к разделу 2.10
//     (неверные id). Включить = opts.numbering, только после правки parse и замера;
//   - таблица → строки «| ячейка | ячейка |» (parse.ts понимает их как пункты);
//   - режим правки: вставки берём, удалённое (w:delText, w:moveFrom) не берём — как в «Без исправлений»;
//   - колонтитулы и сноски не берём (другие части файла); текст полей (оглавление и т.п.) берём как видно в Word;
//   - изображения (этап 1, Nur 03.12): содержимое не читаем, только считаем и берём подпись рядом, если она есть.
//     Изображение = рисунок (w:drawing с a:blip), старый рисунок (v:imagedata), встроенный объект (w:object, напр. Visio).
//     Надпись (text box) — не изображение: её текст уже идёт в поле. Тип изображения («схема», «BPMN») не определяем.
import { inflateRawSync } from "node:zlib";
import { MAX_DOCX_BYTES } from "./docx-limit.ts";

export { MAX_DOCX_BYTES };
const MAX_XML_BYTES = 30 * 1024 * 1024; // распакованный document.xml: защита от «zip-бомбы»

export class DocxError extends Error {}

// --- zip: читаем центральный каталог, достаём нужные файлы ---
function unzip(buf: Uint8Array, names: string[]): Map<string, string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new DocxError("Это не .docx: файл не похож на архив Word");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder("utf-8");
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new DocxError("Файл .docx повреждён");
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + elen + clen;
    if (!names.includes(name)) continue;
    if (usize > MAX_XML_BYTES) throw new DocxError("Файл .docx слишком большой после распаковки");
    if (dv.getUint32(local, true) !== 0x04034b50) throw new DocxError("Файл .docx повреждён");
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = buf.subarray(start, start + csize);
    let raw: Uint8Array;
    if (method === 0) raw = data;
    else if (method === 8) raw = inflateRawSync(data, { maxOutputLength: MAX_XML_BYTES });
    else throw new DocxError("Файл .docx сжат неизвестным способом");
    out.set(name, dec.decode(raw));
  }
  return out;
}

// --- XML: простой проход по тегам, без DOM ---
type Tag = { close: boolean; self: boolean; name: string; attrs: string };
const RE_TOKEN = /<(\/?)([A-Za-z][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|([^<]+)/g;
function* tokens(xml: string): Generator<Tag | string> {
  for (const m of xml.matchAll(RE_TOKEN)) {
    if (m[5] !== undefined) yield m[5];
    else if (m[2]) yield { close: m[1] === "/", self: m[4] === "/", name: m[2], attrs: m[3] };
  }
}
const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? null;
const unescape = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "amp" ? "&" : e === "quot" ? '"' : e === "apos" ? "'" :
    String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));

// --- автонумерация ---
type Lvl = { fmt: string; text: string; start: number };
type Numbering = { lvls: (numId: string, ilvl: number) => Lvl | null; start: (numId: string, ilvl: number) => number };
function readNumbering(xml: string | undefined): Numbering {
  const abs = new Map<string, Map<number, Lvl>>();
  const nums = new Map<string, { abs: string; starts: Map<number, number> }>();
  if (xml) {
    for (const a of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
      const lv = new Map<number, Lvl>();
      for (const l of a[2].matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
        lv.set(+l[1], {
          fmt: l[2].match(/<w:numFmt\b[^>]*w:val="([^"]*)"/)?.[1] ?? "decimal",
          text: unescape(l[2].match(/<w:lvlText\b[^>]*w:val="([^"]*)"/)?.[1] ?? ""),
          start: +(l[2].match(/<w:start\b[^>]*w:val="(\d+)"/)?.[1] ?? 1),
        });
      }
      abs.set(a[1], lv);
    }
    for (const n of xml.matchAll(/<w:num\b[^>]*w:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
      const starts = new Map<number, number>();
      for (const o of n[2].matchAll(/<w:lvlOverride\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvlOverride>/g)) {
        const s = o[2].match(/<w:startOverride\b[^>]*w:val="(\d+)"/);
        if (s) starts.set(+o[1], +s[1]);
      }
      nums.set(n[1], { abs: n[2].match(/<w:abstractNumId\b[^>]*w:val="([^"]+)"/)?.[1] ?? "", starts });
    }
  }
  return {
    lvls: (numId, ilvl) => abs.get(nums.get(numId)?.abs ?? "")?.get(ilvl) ?? null,
    start: (numId, ilvl) => nums.get(numId)?.starts.get(ilvl) ?? abs.get(nums.get(numId)?.abs ?? "")?.get(ilvl)?.start ?? 1,
  };
}

function roman(n: number): string {
  const r: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let s = "";
  for (const [v, t] of r) while (n >= v) { s += t; n -= v; }
  return s;
}
function letter(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s;
  return s;
}
function fmtNum(n: number, fmt: string): string {
  switch (fmt) {
    case "lowerLetter": return letter(n);
    case "upperLetter": return letter(n).toUpperCase();
    case "lowerRoman": return roman(n);
    case "upperRoman": return roman(n).toUpperCase();
    case "russianLower": return "абвгдежзиклмнопрстуфхцчшщэюя"[(n - 1) % 28];
    case "russianUpper": return "АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ"[(n - 1) % 28];
    default: return String(n);
  }
}

// Счётчики по каждому списку (numId): «1.2.3.» собирается из текущих значений уровней.
function numberer(nb: Numbering) {
  const counters = new Map<string, number[]>();
  return (numId: string, ilvl: number): string => {
    const lvl = nb.lvls(numId, ilvl);
    if (!lvl || lvl.fmt === "none") return "";
    if (lvl.fmt === "bullet") return "- ";
    const c = counters.get(numId) ?? [];
    for (let k = 0; k <= ilvl; k++) if (c[k] === undefined) c[k] = nb.start(numId, k) - (k === ilvl ? 1 : 0);
    c[ilvl] += 1;
    c.length = ilvl + 1; // глубже начнётся заново
    counters.set(numId, c);
    const label = lvl.text.replace(/%(\d)/g, (_, d: string) => {
      const k = +d - 1;
      const l = nb.lvls(numId, k);
      return fmtNum(c[k] ?? nb.start(numId, k), l?.fmt ?? "decimal");
    });
    return label ? label + " " : "";
  };
}

// Нумерация из стиля абзаца («Заголовок 1» с numPr в styles.xml).
function styleNums(xml: string | undefined): Map<string, { numId: string; ilvl: number }> {
  const m = new Map<string, { numId: string; ilvl: number }>();
  if (!xml) return m;
  for (const s of xml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const id = s[2].match(/<w:numPr>[\s\S]*?<w:numId\b[^>]*w:val="([^"]+)"/)?.[1];
    if (id) m.set(s[1], { numId: id, ilvl: +(s[2].match(/<w:numPr>[\s\S]*?<w:ilvl\b[^>]*w:val="(\d+)"/)?.[1] ?? 0) });
  }
  return m;
}

// Стили подписи Word: встроенный «caption» (в русском Word «Название объекта»), styleId бывает любым («a7» и т.п.).
function captionStyles(xml: string | undefined): Set<string> {
  const ids = new Set<string>(["Caption"]);
  if (!xml) return ids;
  for (const s of xml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const name = s[2].match(/<w:name\b[^>]*w:val="([^"]*)"/)?.[1]?.trim().toLowerCase();
    if (name === "caption" || name === "название объекта") ids.add(s[1]);
  }
  return ids;
}
// Подпись, написанная вручную: «Рисунок 1», «Рис. 2», «Схема 3», «Figure 4», «Fig. 5».
const RE_CAPTION = /^(рисунок|рис\.|схема|figure|fig\.)\s*№?\s*\d/i;

// Изображения: сколько и подпись каждого (null — подписи рядом нет). Содержимое не анализируется.
export type DocxImages = { count: number; captions: (string | null)[] };

// numbered — абзацы с автонумерацией Word (номера в текст не перенесены, если opts.numbering не включён).
export type DocxText = { text: string; paragraphs: number; tables: number; numbered: number; images: DocxImages };

export function docxToText(buf: Uint8Array, opts: { numbering?: boolean } = {}): DocxText {
  if (buf.length > MAX_DOCX_BYTES) throw new DocxError("Файл больше 4 МБ");
  const files = unzip(buf, ["word/document.xml", "word/numbering.xml", "word/styles.xml"]);
  const doc = files.get("word/document.xml");
  if (!doc) throw new DocxError("В файле нет текста Word (word/document.xml). Старый .doc сохраните как .docx");
  const nb = readNumbering(files.get("word/numbering.xml"));
  const byStyle = styleNums(files.get("word/styles.xml"));
  const capStyles = captionStyles(files.get("word/styles.xml"));
  const label = numberer(nb);

  const lines: string[] = [];
  let paragraphs = 0, tables = 0, numbered = 0;
  // Стек абзацев: надпись (w:txbxContent) — абзац внутри абзаца.
  type P = { text: string; numId: string | null; ilvl: number; style: string | null; seq: boolean };
  const ps: P[] = [];
  // Таблицы: стек (таблица в таблице), строка = массив ячеек, ячейка = текст её абзацев.
  type T = { row: string[] | null; cell: string[] | null };
  const ts: T[] = [];
  let inText = false, tabStops = false, skip = 0, fallback = 0;
  // Изображения и подписи: порядок «изображение / непустой абзац» в документе, подпись ищется по соседям.
  type Ev = { img: true } | { img: false; text: string; caption: boolean };
  const evs: Ev[] = [];
  const drawings: boolean[] = []; // стек w:drawing: true — внутри есть картинка (a:blip)
  let inObject = 0, inInstr = false;

  const emit = (s: string) => {
    const t = ts[ts.length - 1];
    if (t?.cell) t.cell.push(s);
    else lines.push(s);
  };

  for (const tk of tokens(doc)) {
    if (typeof tk === "string") {
      if (inText && !skip && !fallback && ps.length) ps[ps.length - 1].text += unescape(tk);
      if (inInstr && !skip && !fallback && ps.length && /\bSEQ\b/.test(tk)) ps[ps.length - 1].seq = true;
      continue;
    }
    const { name, close, self, attrs } = tk;
    // Удалённое в режиме правки и запасная копия надписи (mc:Fallback дублирует mc:Choice).
    if (name === "w:del" || name === "w:moveFrom") { if (!self) skip += close ? -1 : 1; continue; }
    if (name === "mc:Fallback") { if (!self) fallback += close ? -1 : 1; continue; }
    if (skip || fallback) continue;
    const p = ps[ps.length - 1];
    // Изображения считаются здесь и в текст не попадают.
    if (name === "w:drawing" && !self) {
      if (!close) drawings.push(false);
      else if (drawings.pop()) evs.push({ img: true });
    } else if (name === "a:blip" && !close && drawings.length) drawings[drawings.length - 1] = true;
    else if (name === "w:object" && !self) {
      if (!close) { inObject++; evs.push({ img: true }); } else inObject--;
    } else if (name === "v:imagedata" && !close && !inObject && !drawings.length) evs.push({ img: true });
    else if (name === "w:instrText" && !self) inInstr = !close;
    else if (name === "w:fldSimple" && !close && p && /\bSEQ\b/.test(attr(attrs, "w:instr") ?? "")) p.seq = true;
    switch (name) {
      case "w:p":
        if (self) { if (!ts.length || !ts[ts.length - 1].cell) lines.push(""); break; }
        if (!close) { ps.push({ text: "", numId: null, ilvl: 0, style: null, seq: false }); break; }
        {
          const q = ps.pop()!;
          paragraphs++;
          const num = q.numId ? { numId: q.numId, ilvl: q.ilvl } : q.style ? byStyle.get(q.style) : undefined;
          const lab = opts.numbering && num && num.numId !== "0" ? label(num.numId, num.ilvl) : ""; // пустой пункт списка Word тоже считает
          if (!q.text.trim()) { emit(""); break; }
          {
            const t = q.text.replace(/\s+/g, " ").trim();
            evs.push({ img: false, text: t, caption: q.seq || (!!q.style && capStyles.has(q.style)) || RE_CAPTION.test(t) });
          }
          if (num && num.numId !== "0") numbered++;
          emit(lab + q.text);
        }
        break;
      case "w:t": inText = !close && !self; break;
      case "w:tabs": if (!self) tabStops = !close; break; // описание позиций табуляции в свойствах абзаца, не текст
      case "w:tab": case "w:ptab": if (p && !close && !tabStops) p.text += " "; break;
      case "w:br": case "w:cr": if (p && !close) p.text += "\n"; break;
      case "w:noBreakHyphen": if (p && !close) p.text += "-"; break;
      case "w:softHyphen": break;
      case "w:pStyle": if (p) p.style = attr(attrs, "w:val"); break;
      case "w:numId": if (p) p.numId = attr(attrs, "w:val"); break;
      case "w:ilvl": if (p) p.ilvl = +(attr(attrs, "w:val") ?? 0); break;
      case "w:tbl":
        if (close) { ts.pop(); emit(""); } else if (!self) { ts.push({ row: null, cell: null }); tables++; }
        break;
      case "w:tr": {
        const t = ts[ts.length - 1];
        if (!t) break;
        if (!close) t.row = [];
        else if (t.row) {
          const cells = t.row;
          t.row = null;
          if (cells.some((c) => c.trim())) emit("| " + cells.join(" | ") + " |");
        }
        break;
      }
      case "w:tc": {
        const t = ts[ts.length - 1];
        if (!t) break;
        if (!close) t.cell = [];
        else if (t.cell) {
          t.row?.push(t.cell.map((s) => s.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").replace(/\|/g, "/"));
          t.cell = null;
        }
        break;
      }
    }
  }
  // Пробелы: неразрывный → обычный, хвосты строк убираем, больше двух пустых строк подряд не оставляем.
  const text = lines
    .join("\n")
    .replace(/ /g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, paragraphs, tables, numbered, images: matchCaptions(evs) };
}

// Подпись изображения: соседний непустой абзац-подпись. Сначала ищем сразу после (так в Word по умолчанию),
// потом сразу перед; одна подпись — одному изображению.
function matchCaptions(evs: ({ img: true } | { img: false; text: string; caption: boolean })[]): DocxImages {
  const imgs = evs.flatMap((e, i) => (e.img ? [i] : []));
  const captions: (string | null)[] = imgs.map(() => null);
  const used = new Set<number>();
  const at = (j: number) => { const e = evs[j]; return e && !e.img && e.caption && !used.has(j) ? e.text : null; };
  imgs.forEach((i, k) => { const c = at(i + 1); if (c !== null) { captions[k] = c.slice(0, 200); used.add(i + 1); } });
  imgs.forEach((i, k) => { if (captions[k] !== null) return; const c = at(i - 1); if (c !== null) { captions[k] = c.slice(0, 200); used.add(i - 1); } });
  return { count: imgs.length, captions };
}
