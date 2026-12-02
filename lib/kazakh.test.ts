// Запуск: node --test lib/kazakh.test.ts (из корня папки dalel-ai)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dropKazakh } from "./kazakh.ts";
import { docxToText } from "./docx.ts";
import { parseTz } from "./parse.ts";
import { norm } from "./evidence.ts";

const RU = [
  "Система должна обеспечивать перевод между счетами клиента в течение 10 секунд.",
  "Повторный запрос с тем же ключом идемпотентности не должен приводить к повторному списанию.",
  "Все операции записываются в журнал аудита с указанием пользователя и времени.",
  "Лимит на перевод составляет 500 000 тенге в сутки на одного клиента банка.",
  "При отказе внешней системы операция переводится в статус ожидания и повторяется.",
  "Отчётность формируется ежедневно до 09:00 по времени Астаны для отдела рисков.",
];
const KZ = [
  "Жүйе клиенттің шоттары арасында аударымды 10 секунд ішінде қамтамасыз етуі тиіс.",
  "Сол идемпотенттілік кілтімен қайталанған сұрау қайта есептен шығаруға әкелмеуі керек.",
  "Барлық операциялар пайдаланушы мен уақытты көрсете отырып аудит журналына жазылады.",
  "2.9. Касса;",
  "Жалпы ережелер",
  "Аударым лимиті бір клиентке тәулігіне 500 000 теңгені құрайды.",
  "Сыртқы жүйе істен шыққан кезде операция күту мәртебесіне ауыстырылады.",
];

test("казахская половина + русская: остаётся русская целиком, короткие казахские строки уходят с блоком", () => {
  const r = dropKazakh([...KZ, "", ...RU].join("\n"));
  assert.equal(r.text, RU.join("\n"));
  assert.equal(r.removedLines, KZ.length);
});

test("русское ТЗ с казахскими названиями не трогаем: топоним в строке и список коротких названий", () => {
  const towns = ["- г. Қарағанды;", "- г. Өскемен;", "- г. Ақтөбе;", "- г. Қызылорда;", "- г. Түркістан;", "- г. Әулиекөл;"];
  const src = [RU[0], "Филиалы банка в г. Қарағанды, Өскемен және Ақтөбе подключаются первыми.", RU[1], "Пилот проходит в городах:", ...towns, ...RU.slice(2)].join("\n");
  assert.deepEqual(dropKazakh(src), { text: src, removedLines: 0, removed: "" });
});

test("только казахский текст или короткая казахская цитата — не трогаем", () => {
  const kzOnly = KZ.join("\n");
  assert.equal(dropKazakh(kzOnly).text, kzOnly);
  const quote = [...RU.slice(0, 3), KZ[0], KZ[1], ...RU.slice(3)].join("\n");
  assert.equal(dropKazakh(quote).text, quote);
});

test("K8 .docx: после удаления казахской части — ровно русская половина, цитаты ключей находятся как в ручном тексте", () => {
  const all = docxToText(new Uint8Array(readFileSync("tests/control/K8-ekibastuz-1c.docx"))).text;
  const ru = all.slice(all.indexOf("Техническое задание на оказание услуг по разработке")).trim();
  const r = dropKazakh(all);
  assert.equal(r.text, ru);
  const A = parseTz(readFileSync("tests/control/K8-ekibastuz-1c.ru.txt", "utf8")), B = parseTz(r.text);
  const found = (items: typeof A, q: string) => items.some((i) => norm(i.text).includes(norm(q)));
  let n = 0;
  for (const k of ["gpt", "claude"]) {
    const key = JSON.parse(readFileSync(`tests/control/K8-ekibastuz-1c-key-${k}.json`, "utf8"));
    for (const g of ["must", "optional", "traps", "abstain"]) for (const e of key[g] ?? []) {
      if (!e.quote) continue;
      assert.equal(found(B, e.quote), found(A, e.quote), `${k} ${e.id}`);
      if (found(B, e.quote)) n++;
    }
  }
  assert.equal(n, 47); // целиком; ещё одна находится по частям (score.ts resolveItem) — 48 из 49, как на ручном тексте
});
