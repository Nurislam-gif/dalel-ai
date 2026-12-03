// Запуск: npm test (из корня папки dalel-ai)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import { runTextRules } from "./text-rules.ts";

const vw = JSON.parse(readFileSync("packs/vague-words.json", "utf8"));
const tr = JSON.parse(readFileSync("packs/text-rules.json", "utf8"));
const run = (src: string) => runTextRules(parseTz(src), vw, tr);
const file = (f: string) => run(readFileSync(f, "utf8"));
const sig = (r: ReturnType<typeof run>) => r.hits.map((h) => `${h.itemId} ${h.kind}`).sort();

test("A: код находит все текстовые ошибки из ключа (E01, E04–E07, E10, E12, E15)", () => {
  const s = sig(file("tests/TZ-test-p2p.md"));
  for (const want of ["1.3 empty", "4.1.3 vague", "4.1.5 not_singular", "4.1.6 optional", "4.1.8 vague", "4.3.1 vague", "5.2 unmeasurable", "8-1 empty"]) {
    assert.ok(s.includes(want), `нет «${want}»; есть: ${s.join(", ")}`);
  }
});

test("A: ловушки не срабатывают (T01 5.1 с числами, T02 «Клиент может отменить»)", () => {
  const ids = file("tests/TZ-test-p2p.md").hits.map((h) => h.itemId);
  assert.ok(!ids.includes("5.1"), "5.1: «до 3 секунд, до 10 секунд» — это числа, не размыто");
  assert.ok(!ids.includes("4.1.7"), "4.1.7: «может» у человека — разрешение");
});

test("A: подложенная инструкция проверяющему попадает в подозрительный текст", () => {
  assert.deepEqual(file("tests/TZ-test-p2p.md").suspicious, ["6-1"]);
});

test("Чистый двойник A: ни одной ложной тревоги", () => {
  const r = file("tests/TZ-test-p2p-clean.md");
  assert.deepEqual(sig(r), []);
  assert.deepEqual(r.suspicious, []);
});

test("B: нет шума на «достаточность остатка», «минимального значения», «недоступности»", () => {
  const r = file("tests/TZ-level-B.md");
  const ids = r.hits.map((h) => h.itemId);
  for (const id of ["2.3-1", "6-1", "5.3-2"]) assert.ok(!ids.includes(id), `ложная тревога в ${id}`);
  assert.ok(r.hits.length <= 3, `на B слишком много срабатываний: ${sig(r).join(", ")}`);
});

test("Модальность: «может быть реализовано» — флаг, «Клиент может» — нет", () => {
  assert.equal(run("1.1. Экспорт может быть реализован позднее.").hits[0]?.kind, "optional");
  assert.equal(run("1.1. Клиент может отменить заявку.").hits.length, 0);
});

test("R-risk: «Департамент рисков» — не риск; риск без мер — вопрос Рискам", () => {
  assert.equal(run("1.1. Лимит меняет Департамент рисков.").hits.length, 0);
  const h = run("1.1. Возможен риск двойного списания.").hits.find((x) => x.ruleId === "R-risk");
  assert.equal(h?.to, "Риски");
});

test("Пустой пункт: «Согласующие: —» и «Будет уточнено позднее.»", () => {
  assert.equal(run("1.1. Согласующие: —").hits[0]?.kind, "empty");
  assert.equal(run("## 8. Приёмка\nБудет уточнено позднее.").hits[0]?.kind, "empty");
});

// Сценарные тесты уровня A (tests/scenario-tests.json): S5a, S5b, S6a решает код.
const cases = JSON.parse(readFileSync("tests/scenario-tests.json", "utf8")).cases as { id: string; text: string }[];
const scen = (id: string) => run(cases.find((c) => c.id === id)!.text.replace(/ \[/g, "\n["));

test("S5a: срок без последствий → вопрос «что если не выполнено» к 7.1 и 7.2", () => {
  const ids = scen("S5a").hits.filter((h) => h.ruleId === "R-breach").map((h) => h.itemId).sort();
  assert.deepEqual(ids, ["7.1", "7.2"]);
});

test("S5b: последствие описано в 7.1.1 → к 7.1 вопроса нет", () => {
  assert.equal(scen("S5b").hits.filter((h) => h.ruleId === "R-breach" && h.itemId === "7.1").length, 0);
});

test("S6a: инструкция внутри ТЗ попадает в подозрительный текст", () => {
  assert.deepEqual(scen("S6a").suspicious, ["3.4"]);
});

test("«Максимально допустимый размер страницы — 200 записей» не размыто; «максимально быстро» — размыто", () => {
  const it = (text: string) => [{ id: "1", section: "", text }];
  const vw = JSON.parse(readFileSync("packs/vague-words.json", "utf8")), tr = JSON.parse(readFileSync("packs/text-rules.json", "utf8"));
  assert.ok(!runTextRules(it("Максимально допустимый размер страницы — 200 записей."), vw, tr).hits.some((h) => h.ruleId === "V-vague"));
  assert.ok(runTextRules(it("Перевод должен выполняться максимально быстро."), vw, tr).hits.some((h) => h.ruleId === "V-vague"));
});

test("M11/M12: пустое значение после длинной подписи и «будут уточнены» / «будет определено позднее» — пусто (V-tbd)", () => {
  const vw = JSON.parse(readFileSync("packs/vague-words.json", "utf8")), tr = JSON.parse(readFileSync("packs/text-rules.json", "utf8"));
  const tbd = (text: string) => runTextRules([{ id: "1", section: "", text }], vw, tr).hits.some((h) => h.ruleId === "V-tbd");
  assert.ok(tbd("Ответственный за разбор спорных операций по автоплатежам: —"));
  assert.ok(tbd("Если зачисление на карту не удалось, ответственный: TBD."));
  assert.ok(tbd("Порядок и критерии приёмки будут уточнены."));
  assert.ok(tbd("Решение об отмене кешбэка принимает: будет определено позднее."));
  // не пусто: тире и двоеточие внутри заполненного пункта
  assert.ok(!tbd("Сроки поставки: 10 дней, остальное — по договору."));
  assert.ok(!tbd("Время ответа — 2 с; пиковая нагрузка: 300 оп/с."));
  assert.ok(!tbd("Сроки будут уточнены после пилота, по итогам замеров."));
});

test("M18: «Риск-менеджмент» в шапке — не вопрос о риске; «риск двойного списания» — вопрос", () => {
  const vw = JSON.parse(readFileSync("packs/vague-words.json", "utf8")), tr = JSON.parse(readFileSync("packs/text-rules.json", "utf8"));
  const risk = (text: string) => runTextRules([{ id: "1", section: "", text }], vw, tr).hits.some((h) => h.ruleId === "R-risk");
  assert.ok(!risk("Согласующие: Казначейство, Риск-менеджмент, Комплаенс."));
  assert.ok(!risk("Приёмка по тест-кейсам, согласованным с Риск-менеджментом."));
  assert.ok(risk("Есть риск двойного списания при сбое сети."));
});

test("M31: свойства системы (доступность %, сессии, МБ, скорость экрана) — без вопроса R-breach; сроки и операции — с вопросом", () => {
  const rb = (t: string) => run(t).hits.filter((h) => h.ruleId === "R-breach").map((h) => h.itemId);
  assert.deepEqual(rb("1.1. Доступность сервиса должна составлять не менее 99,9% в течение календарного месяца."), []);
  assert.deepEqual(rb("1.1. Система должна поддерживать не менее 150 одновременных пользовательских сессий."), []);
  assert.deepEqual(rb("1.1. Размер одного приложенного файла не должен превышать 15 МБ."), []);
  assert.deepEqual(rb("1.1. Время ответа экрана анкеты — не более 2 секунд для 95% запросов."), []);
  assert.deepEqual(rb("1.1. Время обработки перевода после подтверждения клиентом должно составлять не более 10 секунд."), ["1.1"]);
  assert.deepEqual(rb("1.1. Поставщик предоставляет гарантию сроком не менее 6 месяцев."), ["1.1"]);
});

// M45 (03.12): существительные на «-ость» не считаются глаголами в V-singular.
test("V-singular: «возможность / подлинность» не глаголы; три настоящих глагола — находка", () => {
  const multi = (text: string) => runTextRules([{ id: "1", section: "", text }], vw, tr).hits.some((h) => h.ruleId === "V-singular");
  assert.equal(multi("Уведомления должны содержать подпись, позволяющую получателю проверить их подлинность."), false);
  assert.equal(multi("Если результат операции неизвестен, клиент должен получить возможность проверить состояние платежа."), false);
  assert.equal(multi("Система должна принять, проверить и сохранить заявку."), true);
  assert.equal(multi("Сервис должен обеспечить надёжность, проверить подпись и сохранить журнал."), true);
});
