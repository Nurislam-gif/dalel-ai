// Запуск: npm test. Кандидаты в противоречия (код), без ИИ.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import { amounts, findCandidates, paramOf } from "./contradictions.ts";

const load = (f: string) => parseTz(readFileSync(f, "utf8"));

test("Суммы: ₸ = тенге = KZT, пробелы в числе, «1 млн»", () => {
  assert.equal(amounts("Лимит — 500 000 ₸ в сутки")[0].value, 500000);
  assert.equal(amounts("лимит 1 000 000 тенге")[0].value, 1000000);
  assert.equal(amounts("лимит 1 млн тенге")[0].value, 1000000);
  assert.equal(amounts("составляет 10 000 000 KZT.")[0].unit, "KZT");
  // 23.11: млрд и цитата с множителем (раньше «1 млн тенге» показывалось как «1 тенге»).
  assert.deepEqual(amounts("лимит 1 млрд тенге").map((a) => [a.value, a.raw]), [[1e9, "1 млрд тенге"]]);
  assert.deepEqual(amounts("лимит 2 миллиарда тенге").map((a) => [a.value, a.raw]), [[2e9, "2 миллиарда тенге"]]);
  assert.deepEqual(amounts("лимит 1,5 млн. тенге").map((a) => [a.value, a.raw]), [[1.5e6, "1,5 млн. тенге"]]);
  assert.deepEqual(amounts("до 500 тыс. ₸").map((a) => [a.value, a.raw]), [[5e5, "500 тыс. ₸"]]);
  assert.deepEqual(amounts("лимит 1 000 000 тенге").map((a) => a.raw), ["1 000 000 тенге"]);
  assert.equal(amounts("1 миллион тенге")[0].value, amounts("1 000 000 тенге")[0].value);
  assert.equal(amounts("за 2 минуты")[0].value, 120);
});

test("A: суточный лимит 4.2.1 и 6.3 — кандидат (ключ E08); минимум 100 ₸ — нет (ловушка T03)", () => {
  const c = findCandidates(load("tests/TZ-test-p2p.md"));
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.deepEqual([c[0].a.itemId, c[0].b.itemId], ["4.2.1", "6.3"]);
});

test("A: «обычно до 3 с, в пик до 10 с» в одном пункте — не кандидат (ловушка T01)", () => {
  const c = findCandidates(load("tests/TZ-test-p2p.md"));
  assert.ok(!c.some((x) => x.a.itemId === "5.1" || x.b.itemId === "5.1"));
});

test("Чистый двойник A: кандидатов нет", () => {
  assert.deepEqual(findCandidates(load("tests/TZ-test-p2p-clean.md")), []);
});

test("B: минимум, максимум на операцию и максимум за сутки — разные параметры", () => {
  const c = findCandidates(load("tests/TZ-level-B.md"));
  assert.deepEqual(c, [], JSON.stringify(c, null, 1));
});

// Урок ReqLens: ложный конфликт «12 мес против 12 мес». Равные числа — не кандидат, даже в разных пунктах.
test("Равные значения в разных пунктах — не кандидат; разные — кандидат", () => {
  const it = (id: string, text: string) => ({ id, section: id.split(".")[0], text });
  assert.equal(findCandidates([it("2.1", "Ключ повтора хранится 24 часа."), it("5.4", "Срок хранения ключа повтора — 24 часа.")]).length, 0);
  assert.equal(findCandidates([it("2.1", "Суточный лимит перевода — 500 000 ₸."), it("6.3", "Суточный лимит перевода: 500 000 тенге.")]).length, 0);
  assert.equal(findCandidates([it("2.1", "Суточный лимит перевода — 500 000 ₸."), it("6.3", "Суточный лимит перевода: 700 000 тенге.")]).length, 1);
});

test("Сроки в днях: календарные и рабочие — разные единицы", () => {
  assert.deepEqual(amounts("через 30 календарных дней после одобрения").map((a) => [a.value, a.unit]), [[30, "day"]]);
  assert.deepEqual(amounts("в течение 5 рабочих дней").map((a) => [a.value, a.unit]), [[5, "workday"]]);
  assert.deepEqual(amounts("не позднее 2 суток").map((a) => [a.value, a.unit]), [[2, "day"]]);
  assert.deepEqual(amounts("через 3 дня; 1 день"), amounts("через 3 дня; 1 день")); // не падает на «дня/день»
});

test("M01: параметр не распознан у обоих пунктов — пара по единице и предмету (D-G2, W22)", () => {
  const items = [
    { id: "2.3", section: "", text: "После нажатия «Обменять» курс фиксируется для клиента на 60 секунд." },
    { id: "3.7", section: "", text: "Фиксированный курс действует 2 минуты с момента нажатия «Обменять»." },
  ];
  const c = findCandidates(items);
  assert.equal(c.length, 1);
  assert.equal(c[0].param, "?");
});

test("M01: «?» с известным параметром не сравниваем (шумные пары на B и двойнике)", () => {
  const items = [
    { id: "1", section: "", text: "Минимальная сумма перевода — 100 тенге." },
    { id: "2", section: "", text: "Сумма перевода составляет 200 000 тенге для клиентов с пакетом." },
  ];
  assert.equal(findCandidates(items).length, 0);
});

test("M10: «не может превышать» — это максимум (K9 автоплатёж 500 000 / 300 000)", () => {
  assert.equal(paramOf("Сумма одного автоплатежа не может превышать 300 000 тенге."), "макс");
  const items = [
    { id: "3.2", section: "", text: "Максимальная сумма одного автоплатежа — 500 000 тенге." },
    { id: "7.1", section: "", text: "Сумма одного автоплатежа не может превышать 300 000 тенге." },
  ];
  assert.equal(findCandidates(items).length, 1);
});

// M01 (03.12): «лимит» и «максимальный» — один параметр; «лимит» остаётся в param, чтобы конфликт ушёл в F04.
test("«Лимит» = «максимум»: W23 3.1/3.3 — кандидат, param с «лимит»", () => {
  const items = [
    { id: "3.1", section: "", text: "Максимальный кешбэк — 10 000 тенге в месяц на клиента." },
    { id: "3.3", section: "", text: "Лимит кешбэка на клиента — 15 000 тенге за календарный месяц." },
  ];
  const c = findCandidates(items);
  assert.equal(c.length, 1);
  assert.equal(c[0].param, "лимит+макс+месяц");
  assert.equal(paramOf(items[1].text), "лимит+месяц");
});
