// Код-ворота доказательства (docs/CHECK-MATRIX.md, колонка «Код-ворота»).
// Часть получает found, только если цитата проходит правило; иначе found понижается до partial.
// Части находим по словам в названии, а не по номеру: так правило не ломается при правке пакета.

const TIME = /\d[\d\s.,]*\s*(?:мс|миллисекунд\p{L}*|с(?![\p{L}])|сек\p{L}*|мин\p{L}*|час\p{L}*|дн\p{L}*|дней|сут\p{L}*|недел\p{L}*|месяц\p{L}*|лет|год\p{L}*)/iu;
const SECONDS = /\d[\d\s.,]*\s*(?:мс|с(?![\p{L}])|сек\p{L}*)/iu;
const MONEY = /\d[\d\s.,]*\s*(?:₸|тенге|KZT|тг(?![\p{L}])|млн|тыс)/iu;
const NUMBER = /\d/;
const WORD_NUM = /(?<![\p{L}])(один|одна|два|две|двух|три|трёх|трех|четыр\p{L}*|пять|пяти|десят\p{L}*|сутки|суток)(?![\p{L}])/iu;
const num = (re: RegExp) => (q: string) => re.test(q) || (re !== MONEY && WORD_NUM.test(q));

type Gate = { part: RegExp; test: (quote: string) => boolean; rule: string };

export const GATES: Record<string, Gate[]> = {
  F02: [{ part: /сколько хранится/i, test: num(TIME), rule: "срок хранения: число и единица времени" }],
  F03: [
    { part: /^тайм-аут/i, test: num(SECONDS), rule: "тайм-аут: число и секунды" },
    { part: /в какой срок/i, test: num(TIME), rule: "срок разбора зависших: число и единица" },
  ],
  F04: [{ part: /^значение/i, test: num(MONEY), rule: "значение лимита: число и валюта" }],
  F11: [
    { part: /срок/i, test: num(TIME), rule: "срок кода: число и единица" },
    { part: /попыт/i, test: num(NUMBER), rule: "попытки: число" },
  ],
  F12: [{ part: /срок хранения/i, test: num(TIME), rule: "срок хранения: число и единица" }],
  G03: [
    { part: /текущ/i, test: num(NUMBER), rule: "текущее значение: число" },
    { part: /целев/i, test: num(NUMBER), rule: "целевое значение: число" },
  ],
  G11: [{ part: /./, test: num(NUMBER), rule: "нагрузка, скорость, простой: числа" }],
};

// null — ворота пройдены или для части их нет; строка — какое правило не выполнено.
export function gateFails(checkId: string, part: string, quote: string): string | null {
  for (const g of GATES[checkId] ?? []) {
    if (g.part.test(part) && !g.test(quote)) return g.rule;
  }
  return null;
}
