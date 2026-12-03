// Запуск: npm test (из корня папки dalel-ai)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTz } from "./parse.ts";
import { domainFor, domainFrom, domainWords, nonFintechWarning, planChecks, suggestDomain, type Pack } from "./applicability.ts";

const g = JSON.parse(readFileSync("packs/general.json", "utf8"));
const f = JSON.parse(readFileSync("packs/fintech.json", "utf8"));
const A = parseTz(readFileSync("tests/TZ-test-p2p.md", "utf8"));
const B = parseTz(readFileSync("tests/TZ-level-B.md", "utf8"));
const off = (items: ReturnType<typeof parseTz>, d: "fintech" | "general") =>
  planChecks(items, d, g, f).filter((p) => !p.applicable).map((p) => p.checkId).sort();

test("Все 41 проверка в плане, ни одна не пропадает", () => {
  assert.equal(planChecks(A, "fintech", g, f).length, g.checks.length + f.checks.length);
});

test("A, финтех: не применимы кредит (F14–F18), многошаговый ввод G06, замена системы G13 и заменённые G09/G10/G14", () => {
  assert.deepEqual(off(A, "fintech"), ["F14", "F15", "F16", "F17", "F18", "G06", "G09", "G10", "G13", "G14"]);
});

test("B: «creditAccount» в примере JSON не включает кредитные проверки", () => {
  for (const id of ["F14", "F15", "F16", "F17", "F18"]) assert.ok(off(B, "fintech").includes(id), id);
});

test("Отрасль «Общее»: финтех-проверки не запускаются, G09 работает", () => {
  const o = off(B, "general");
  assert.ok(f.checks.every((c: { id: string }) => o.includes(c.id)));
  assert.ok(!o.includes("G09"));
});

test("У неприменимой проверки есть причина; у применимой по условию — пункт-доказательство", () => {
  const p = planChecks(A, "fintech", g, f);
  assert.ok(p.every((x) => x.reason.length > 0));
  const g08 = p.find((x) => x.checkId === "G08")!;
  assert.equal(g08.evidenceItemId, "4.3.1");
});

test("Порядок: G18 раньше G04 (dependsOn), неприменимые в конце", () => {
  const ids = planChecks(A, "fintech", g, f).map((x) => x.checkId);
  assert.ok(ids.indexOf("G18") < ids.indexOf("G04"));
  const firstOff = planChecks(A, "fintech", g, f).findIndex((x) => !x.applicable);
  assert.ok(planChecks(A, "fintech", g, f).slice(firstOff).every((x) => !x.applicable));
});

test("Подсказка отрасли: A и B — финтех; текст без денег — без подсказки", () => {
  assert.equal(suggestDomain(A, f), "fintech");
  assert.equal(suggestDomain(B, f), "fintech");
  assert.equal(suggestDomain(parseTz("1.1. Сотрудник заполняет заявку на отпуск."), f), null);
});

test("Слово условия ищется с начала слова: «форма» не находится в «информационных»", () => {
  const p = planChecks(parseTz("1.1. Исполнитель: Департамент информационных технологий."), "general", g, f);
  assert.equal(p.find((x) => x.checkId === "G06")!.applicable, false);
});

// Урок K1 (19.11): «счёт» внутри «расчёт / пересчёт» давал подсказку «финтех» для ТЗ на 1С-зарплату.
// С 02.12 подсказка ничего не выключает (только финтех), но остаётся для будущих отраслей — проверяем её.
test("Подсказка: «расчёт», «пересчёт» — не счёт; K1 (1С-зарплата) — без подсказки; D (счета и платёжная система) — финтех", () => {
  const F = JSON.parse(readFileSync("packs/fintech.json", "utf8")) as Pack;
  const it = (text: string) => [{ id: "1", section: "", text }];
  assert.equal(suggestDomain(it("Расчёт среднего заработка, перерасчёт, расчет базы, пересчет итогов."), F), null);
  assert.equal(suggestDomain(it("Счёт оплачивается; платёж проходит; списание со счёта."), F), "fintech");
  assert.equal(suggestDomain(parseTz(readFileSync("tests/TZ-level-C-K1.md", "utf8")), F), null);
  assert.equal(suggestDomain(parseTz(readFileSync("tests/TZ-level-C-D.md", "utf8")), F), "fintech");
  for (const f of ["tests/TZ-test-p2p.md", "tests/TZ-test-p2p-clean.md", "tests/TZ-level-B.md"]) assert.equal(suggestDomain(parseTz(readFileSync(f, "utf8")), F), "fintech", f);
});

test("Только финтех (Nur 02.12): финтех-проверки включены и в ТЗ без денег; кредит F14–F18 по-прежнему не применим", () => {
  const K1 = parseTz(readFileSync("tests/TZ-level-C-K1.md", "utf8"));
  assert.equal(domainFor(K1, f), "fintech");
  assert.equal(domainFor(parseTz("1.1. Сотрудник заполняет заявку на отпуск."), f), "fintech");
  const p = planChecks(K1, domainFor(K1, f), g, f);
  assert.ok(!p.some((x) => x.reason.includes("отрасль «Общее»")));
  for (const id of ["F14", "F15", "F16", "F17", "F18"]) assert.equal(p.find((x) => x.checkId === id)!.applicable, false, id);
});

test("Отрасль в скриптах: по умолчанию финтех; DALEL_DOMAIN=general только для опытов", () => {
  const acc = parseTz("[1] Списание медикаментов по отделениям.\n[2] Акт списания и счет-фактура.\n[3] Списание в разрезе пациента.");
  assert.deepEqual(domainWords(acc, f)[0], ["списание", 2]);
  assert.equal(domainFrom("general", acc, f), "general");
  assert.equal(domainFrom(undefined, acc, f), "fintech");
  assert.equal(domainFrom(undefined, parseTz("1.1. Сотрудник заполняет заявку на отпуск."), f), "fintech");
  assert.equal(domainFrom("что-то", A, f), "fintech");
});

test("M26: «Вне рамок: кредитные карты» не включает кредитные проверки; настоящий кредит — включает", () => {
  const credit = (src: string) => planChecks(parseTz(src), "fintech", g, f).filter((p) => p.applicable && ["F14", "F17"].includes(p.checkId)).length;
  assert.equal(credit("1.1. Программа начисляет кешбэк по дебетовым картам.\n1.4. Вне рамок: кредитные карты, корпоративные карты."), 0);
  assert.equal(credit("1.1. Клиент подаёт заявку на потребительский кредит.\n1.3. Вне рамок: рефинансирование."), 2);
});

test("M22: у каждой проверки в пакетах есть текст вопроса (иначе карточка без вопроса)", () => {
  for (const pack of [g, f]) for (const c of pack.checks) assert.ok((c.question ?? "").trim(), `${pack.name} ${c.id}: пустой question`);
});

// Nur 03.12: предупреждение «похоже, не финтех-ТЗ» до проверки. Ложное предупреждение на финтех-ТЗ хуже пропуска.
test("Предупреждение: ни одного ложного на рабочих финтех-ТЗ (A, A-clean, B, D, K7, W01–W05, W21–W24)", () => {
  const ai = ["W01-p2p", "W02-incoming", "W03-requisites", "W04-qr-refund", "W05-dispute", "W21-online-loan", "W22-fx-exchange", "W23-cashback", "W24-instant-payments"].map((x) => `tests/control/ai/${x}.ru.txt`);
  for (const p of ["tests/TZ-test-p2p.md", "tests/TZ-test-p2p-clean.md", "tests/TZ-level-B.md", "tests/TZ-level-C-D.md", "tests/K7-bank-pos-qr.ru.txt", ...ai])
    assert.equal(nonFintechWarning(parseTz(readFileSync(p, "utf8")), f), false, p);
});

test("Предупреждение: K1 (1С-зарплата) и текст без денег — да; пустой текст и пакет без словаря — нет", () => {
  assert.equal(nonFintechWarning(parseTz(readFileSync("tests/TZ-level-C-K1.md", "utf8")), f), true);
  assert.equal(nonFintechWarning(parseTz("1.1. Сотрудник заполняет заявку на отпуск."), f), true);
  assert.equal(nonFintechWarning([], f), false);
  assert.equal(nonFintechWarning(parseTz("1.1. Сотрудник заполняет заявку на отпуск."), { ...f, detect: undefined }), false);
});

// Известное ограничение, зафиксировано тестом: если словарь изменится и K8 начнёт ловиться — тест упадёт, и это надо будет заметить.
test("Предупреждение: K8 (больница, 1С) НЕ ловится — «списание лекарств» и «счет» выглядят как финтех", () => {
  assert.equal(nonFintechWarning(parseTz(readFileSync("tests/control/K8-ekibastuz-1c.ru.txt", "utf8")), f), false);
});
