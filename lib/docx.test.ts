// Запуск: node --test lib/docx.test.ts (из корня папки dalel-ai)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { docxToText, DocxError, MAX_DOCX_BYTES } from "./docx.ts";
import { parseTz } from "./parse.ts";
import { norm } from "./evidence.ts";

// Минимальный zip-архив (как .docx) из файлов в памяти.
function zip(files: Record<string, string>, store = false): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, body] of Object.entries(files)) {
    const nb = enc.encode(name), raw = enc.encode(body);
    const data = store ? raw : new Uint8Array(deflateRawSync(raw));
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(8, store ? 0 : 8, true);
    h.setUint32(18, data.length, true); h.setUint32(22, raw.length, true); h.setUint16(26, nb.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(10, store ? 0 : 8, true);
    c.setUint32(20, data.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, Object.keys(files).length, true); e.setUint16(10, Object.keys(files).length, true);
  e.setUint32(12, size, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let p = 0;
  for (const b of all) { out.set(b, p); p += b.length; }
  return out;
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const doc = (body: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`;
const p = (t: string, ppr = "") => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const docx = (body: string, extra: Record<string, string> = {}) => zip({ "word/document.xml": doc(body), ...extra });

test("абзацы → строки; табуляция → пробел; неразрывный пробел → обычный; сущности XML", () => {
  const r = docxToText(docx(
    p("Перевод &lt;до&gt; 100 000 ₸ &amp; «комиссия»") +
    `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Приход ФА</w:t></w:r><w:r><w:tab/><w:t>(1.1);</w:t></w:r></w:p>` +
    `<w:p><w:r><w:t>строка</w:t><w:br/><w:t>вторая</w:t></w:r></w:p>`,
  ));
  assert.equal(r.text, "Перевод <до> 100 000 ₸ & «комиссия»\nПриход ФА (1.1);\nстрока\nвторая");
  assert.equal(r.paragraphs, 3);
});

test("режим правки: вставки берём, удалённое и перемещённое-откуда — нет", () => {
  const r = docxToText(docx(
    `<w:p><w:r><w:t xml:space="preserve">Лимит </w:t></w:r><w:del w:id="1"><w:r><w:delText>50 000</w:delText></w:r></w:del>` +
    `<w:ins w:id="2"><w:r><w:t>100 000</w:t></w:r></w:ins><w:moveFrom w:id="3"><w:r><w:t> старое</w:t></w:r></w:moveFrom></w:p>`,
  ));
  assert.equal(r.text, "Лимит 100 000");
});

test("таблица → строки «| … |», ячейка из нескольких абзацев склеивается; parse видит пункт", () => {
  const cell = (...ps: string[]) => `<w:tc>${ps.map((t) => p(t)).join("")}</w:tc>`;
  const r = docxToText(docx(
    p("Лимиты:") +
    `<w:tbl><w:tr>${cell("Операция")}${cell("Лимит")}</w:tr><w:tr>${cell("Перевод")}${cell("100 000 ₸", "в сутки")}</w:tr></w:tbl>` +
    p("Конец."),
  ));
  assert.equal(r.tables, 1);
  assert.match(r.text, /^\| Перевод \| 100 000 ₸ в сутки \|$/m);
  assert.ok(parseTz(r.text).some((i) => i.text === "Перевод | 100 000 ₸ в сутки"));
});

test("автонумерация Word по умолчанию не ставится, но считается; с opts.numbering — «1.», «1.1.», маркер «- »", () => {
  const numbering = `<w:numbering ${W}>` +
    `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>` +
    `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2."/></w:lvl></w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val=""/></w:lvl></w:abstractNum>` +
    `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
  const np = (t: string, id: number, lvl: number) => p(t, `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${id}"/></w:numPr>`);
  const f = docx(np("Общие", 1, 0) + np("Цель", 1, 1) + np("Срок", 1, 1) + np("Платежи", 1, 0) + np("Лимит", 1, 1) + np("точка", 2, 0), { "word/numbering.xml": numbering });
  const off = docxToText(f);
  assert.equal(off.text, "Общие\nЦель\nСрок\nПлатежи\nЛимит\nточка");
  assert.equal(off.numbered, 6);
  assert.equal(docxToText(f, { numbering: true }).text, "1. Общие\n1.1. Цель\n1.2. Срок\n2. Платежи\n2.1. Лимит\n- точка");
});

// --- Изображения (этап 1, 03.12): считаем и берём подпись рядом; содержимое и тип не определяем. ---
// Рисунок так, как его пишет Word: w:drawing → wp:inline → a:graphic → pic:pic → a:blip.
const IMG = `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Рисунок 1" descr="схема"/><a:graphic><a:graphicData><pic:pic>` +
  `<pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
// Подпись через «Вставить название»: стиль подписи + поле SEQ.
const CAP = (t: string, n: number) => `<w:p><w:pPr><w:pStyle w:val="a7"/></w:pPr><w:r><w:t xml:space="preserve">${t.split("#")[0]}</w:t></w:r>` +
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> SEQ Рисунок \\* ARABIC </w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${n}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>` +
  `<w:r><w:t xml:space="preserve">${t.split("#")[1] ?? ""}</w:t></w:r></w:p>`;
const STYLES = `<w:styles ${W}><w:style w:type="paragraph" w:styleId="a7"><w:name w:val="caption"/></w:style></w:styles>`;
const withImg = (body: string) => docx(body, { "word/styles.xml": STYLES });

test("изображения: DOCX без изображений → 0, подписей нет", () => {
  const r = docxToText(docx(p("Рисунок 1 — в тексте упоминается, но картинки нет")));
  assert.deepEqual(r.images, { count: 0, captions: [] });
});

test("изображения: одно изображение с подписью Word (стиль + SEQ) → подпись дословно", () => {
  const r = docxToText(withImg(p("Архитектура:") + IMG + CAP("Рисунок # — Sequence Diagram оплаты", 1) + p("Далее.")));
  assert.deepEqual(r.images, { count: 1, captions: ["Рисунок 1 — Sequence Diagram оплаты"] });
});

test("изображения: несколько изображений, подписи и до, и после, одна без подписи", () => {
  const r = docxToText(withImg(
    IMG + CAP("Рисунок # Общая архитектура системы", 1) +
    p("Текст между рисунками.") +
    p("Рис. 2. Процесс возврата") + IMG + // подпись над рисунком, обычным абзацем
    p("Обычный абзац.") + IMG + p("Ещё абзац."),
  ));
  assert.deepEqual(r.images, { count: 3, captions: ["Рисунок 1 Общая архитектура системы", "Рис. 2. Процесс возврата", null] });
});

test("изображения: изображение без подписи; соседний обычный абзац подписью не считается", () => {
  const r = docxToText(withImg(p("Схема ниже показывает процесс.") + IMG + p("Платёж проводится за 3 секунды.")));
  assert.deepEqual(r.images, { count: 1, captions: [null] });
});

test("изображения: одна подпись не достаётся двум рисункам; два рисунка подряд", () => {
  const r = docxToText(withImg(IMG + CAP("Рисунок #", 1) + IMG + IMG));
  assert.deepEqual(r.images, { count: 3, captions: ["Рисунок 1", null, null] });
});

test("изображения: надпись не считается, копия mc:Fallback не задваивает, Visio (w:object) считается один раз", () => {
  const textbox = `<w:p><w:r><w:drawing><wp:anchor><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>${p("Текст в надписи")}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`;
  const alt = `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId6"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></mc:Choice>` +
    `<mc:Fallback><w:pict><v:shape><v:imagedata r:id="rId6"/></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
  const visio = `<w:p><w:r><w:object><v:shape><v:imagedata r:id="rId7" o:title=""/></v:shape><o:OLEObject ProgID="Visio.Drawing.15" r:id="rId8"/></w:object></w:r></w:p>`;
  const oldPict = `<w:p><w:r><w:pict><v:shape><v:imagedata r:id="rId9"/></v:shape></w:pict></w:r></w:p>`;
  const r = docxToText(withImg(textbox + alt + visio + p("Схема 3. BPMN-процесс платежа") + oldPict));
  assert.equal(r.images.count, 3);
  assert.deepEqual(r.images.captions, [null, "Схема 3. BPMN-процесс платежа", null]);
  assert.match(r.text, /Текст в надписи/);
});

test("изображения: в текст для проверки ничего не добавляют (абзац с рисунком = пустой абзац, подпись — как была)", () => {
  const body = (img: string) => p("Архитектура:") + img + CAP("Рисунок # — схема", 1) + p("Лимит 100 000 ₸ в сутки.");
  const r = docxToText(withImg(body(IMG)));
  assert.equal(r.text, docxToText(withImg(body("<w:p></w:p>"))).text);
  assert.equal(r.text, "Архитектура:\n\nРисунок 1 — схема\nЛимит 100 000 ₸ в сутки.");
});

test("ошибки: не zip, нет document.xml, больше лимита", () => {
  assert.throws(() => docxToText(new TextEncoder().encode("%PDF-1.7 ...")), DocxError);
  assert.throws(() => docxToText(zip({ "content.xml": "<x/>" })), /word\/document\.xml/);
  assert.throws(() => docxToText(new Uint8Array(MAX_DOCX_BYTES + 1)), /4 МБ/);
  assert.equal(docxToText(zip({ "word/document.xml": doc(p("без сжатия")) }, true)).text, "без сжатия");
});

// Замер 30.11 на настоящем файле: K8 (Экибастуз). В .docx две половины — казахская и русская;
// tests/control/K8-ekibastuz-1c.ru.txt — русская половина, вставленная руками 24.11.
test("K8 .docx: русская половина = ручная вставка с точностью до пробелов, цитаты ключей находятся так же", () => {
  const all = docxToText(new Uint8Array(readFileSync("tests/control/K8-ekibastuz-1c.docx"))).text;
  const ru = all.slice(all.indexOf("Техническое задание на оказание услуг по разработке"));
  const man = readFileSync("tests/control/K8-ekibastuz-1c.ru.txt", "utf8");
  const z = (s: string) => s.replace(/\s+/g, "");
  assert.equal(z(ru), z(man));
  const A = parseTz(man), B = parseTz(ru);
  const zb = new Set(B.map((i) => z(i.text)));
  assert.ok(A.filter((i) => zb.has(z(i.text))).length >= 184, "пунктов с тем же текстом меньше 184 из 195"); // 11 — список «1.\tАвтоматическая…»: с табом он теперь список
  const found = (items: typeof A, q: string) => items.some((i) => norm(i.text).includes(norm(q)));
  for (const k of ["gpt", "claude"]) {
    const key = JSON.parse(readFileSync(`tests/control/K8-ekibastuz-1c-key-${k}.json`, "utf8"));
    for (const g of ["must", "optional", "traps", "abstain"]) for (const e of key[g] ?? []) {
      if (e.quote) assert.equal(found(B, e.quote), found(A, e.quote), `${k} ${e.id}: цитата находится по-разному`);
    }
  }
});
