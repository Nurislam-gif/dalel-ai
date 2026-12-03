// Правила по тексту (PLAN §3 п.3). Только код, без ИИ.
// Словари — packs/vague-words.json и packs/text-rules.json; код их только читает.
import type { Item } from "./parse.ts";

export type TextHit = {
  ruleId: string; // V-vague, V-optional, V-tbd, V-number, V-singular или id из text-rules.json
  kind: "vague" | "optional" | "empty" | "unmeasurable" | "not_singular" | "question";
  severity: "critical" | "high" | "medium";
  itemId: string;
  match: string; // что сработало (слово или фраза из пункта)
  reason: string;
  to?: string; // адресат вопроса (только для правил из text-rules.json)
  questionKind?: string;
  question?: string;
};

type VagueWords = {
  vague: string[];
  optionalModality: string[];
  permissionNotOptional: { flagPatterns: string[] };
  tbd: { values: string[] };
  needsNumber: { words: string[]; units: string[] };
};
type TextRule = {
  id: string; match: string; kind: string; to: string; severity: TextHit["severity"]; question: string;
  skipIf?: string; needsNumberOrProhibition?: boolean;
};
export type TextRulesPack = { rules: TextRule[]; suspicious: { match: string } };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Начало слова для кириллицы: \b в JS понимает только латиницу.
const wordStart = (s: string) => `(?<![\\p{L}\\p{N}])${esc(s)}`;
const firstLine = (t: string) => t.split("\n")[0];
const short = (t: string) => {
  const s = firstLine(t).replace(/\s+/g, " ").trim();
  return s.length > 90 ? s.slice(0, 87) + "…" : s;
};

export function numberWithUnit(text: string, units: string[]): boolean {
  const u = units.map((x) => esc(x)).sort((a, b) => b.length - a.length).join("|");
  return new RegExp(`\\d[\\d\\s.,]*\\s*(?:${u})(?![\\p{L}])`, "iu").test(text) ||
    new RegExp(`\\d[\\d\\s.,]*\\s*(?:${u})`, "iu").test(text.replace(/\s+/g, " ")) && /\d\s*%/.test(text);
}

// «Перечисления без конца» (и т.д.) — мелочь, остальные размытые слова — важно.
const OPEN_LIST = ["и т.д.", "и т. д.", "и т.п.", "и др.", "и прочее", "прочее"];
const MODAL = /(?<![\p{L}])(должен|должна|должно|должны|необходимо|обязан|требуется|нужно)(?![\p{L}])/iu;
const INFINITIVE = /(?<![\p{L}])\p{L}{3,}(?:ть|чь|ться)(?![\p{L}])/giu; // «-ти» не берём: «недоступности» — не глагол
// Не размыто: «достаточность остатка» (проверяемое условие), «ниже минимального значения» (ссылка на параметр).
// «Максимально допустимый размер страницы — 200 записей»: у «максимально» в той же фразе есть число — не размыто.
const NOT_VAGUE = /достаточност\p{L}*|(минимальн|максимальн)\p{L}*\s+(значени|сумм|лимит|порог|размер)\p{L}*|(минимальн|максимальн)\p{L}*[^.!?\n]*?\d/giu;
const TBD_END = /(?<![\p{L}])(будет|будут)\s+(уточнен|определен)\p{L}*(\s+(позднее|позже|дополнительно))?\.?$/iu;
// Существительные на «-ость» («возможность», «подлинность») — не глаголы (M45: PayFlow, W01, W03–W05).
const NOT_INFINITIVE = new Set(["быть", "иметь", "мочь", "стать", "часть", "сеть", "связь", "есть", "путь"]);

export function runTextRules(items: Item[], vw: VagueWords, tr: TextRulesPack): { hits: TextHit[]; suspicious: string[] } {
  const hits: TextHit[] = [];
  const add = (h: TextHit) => hits.push(h);

  const vagueRes = vw.vague.map((w) => ({ w, re: new RegExp(wordStart(w.trim()), "iu") }));
  const optRes = [...vw.optionalModality, ...vw.permissionNotOptional.flagPatterns].map((w) => ({ w, re: new RegExp(wordStart(w), "iu") }));
  const needWordRes = vw.needsNumber.words.map((w) => ({ w, re: new RegExp(wordStart(w), "iu") }));
  const tbdVals = vw.tbd.values.map((v) => v.toLowerCase());

  for (const it of items) {
    const text = it.text;
    const isTableRow = text.includes(" | ");
    const isCode = /^[{[`]/.test(text.split("\n").slice(-1)[0] ?? "") && /[{}]/.test(text);
    const hasNum = numberWithUnit(text, vw.needsNumber.units);

    // Пустой раздел / «будет уточнено»: весь текст (или текст после «Метка:») равен значению или начинается с него.
    const body = text.replace(/^[^:\n]{1,40}:\s*/, "").trim().toLowerCase();
    const whole = text.trim().toLowerCase();
    // Подпись длиннее 40 знаков («Если зачисление не удалось, ответственный: TBD.»): значение после последнего двоеточия — только точное совпадение (M11).
    const tail = text.includes(":") ? text.slice(text.lastIndexOf(":") + 1).trim().toLowerCase() : "";
    const tbd = tbdVals.find((v) => [body, whole].some((t) => t === v || t === v + "." || (v.length > 2 && t.startsWith(v))) || tail === v || tail === v + ".")
      // Пункт кончается «будет/будут уточнен(о/ы) / определено позднее» — то же «будет уточнено» в другой форме (M12).
      ?? (TBD_END.test(text.trim()) ? text.trim().match(TBD_END)![0].replace(/\.$/, "").toLowerCase() : undefined);
    if (tbd) {
      add({ ruleId: "V-tbd", kind: "empty", severity: "critical", itemId: it.id, match: tbd, reason: "пункт пустой или «будет уточнено»" });
      continue;
    }
    if (isTableRow || isCode) continue;

    // Необязательность: «желательно», «может быть реализовано». «Клиент может…» — разрешение, не флаг.
    const opt = optRes.find((o) => o.re.test(text));
    if (opt) add({ ruleId: "V-optional", kind: "optional", severity: "critical", itemId: it.id, match: opt.w, reason: "необязательная формулировка: требование можно не выполнять" });

    // Размытые слова. Если в пункте есть число с единицей, «минимальная сумма 100 ₸» — не размыто.
    if (!hasNum) {
      const t2 = text.replace(NOT_VAGUE, " ");
      const v = vagueRes.find((x) => x.re.test(t2) && !(opt && opt.w.includes(x.w.trim())));
      if (v) {
        const open = OPEN_LIST.includes(v.w.trim());
        add({ ruleId: "V-vague", kind: "vague", severity: open ? "medium" : "high", itemId: it.id, match: v.w.trim(),
          reason: open ? "перечисление без конца: не ясно, что ещё входит" : "размытое слово без числа: нельзя проверить" });
      }
    }

    // Нужна цифра: «время / нагрузка / доступность…» в требовании без числа с единицей.
    if (!hasNum && MODAL.test(text) || !hasNum && /(?<![\p{L}])(систем\p{L}*|сервис\p{L}*)\s+должн/iu.test(text)) {
      const n = needWordRes.find((x) => x.re.test(firstLine(text)));
      if (n) add({ ruleId: "V-number", kind: "unmeasurable", severity: "high", itemId: it.id, match: n.w, reason: "требование про измеримую величину без числа и единицы" });
    }

    // Несколько действий в одном требовании: 3+ разных глагола-инфинитива в вводной строке.
    if (MODAL.test(firstLine(text))) {
      const verbs = new Set((firstLine(text).match(INFINITIVE) ?? []).map((v) => v.toLowerCase()).filter((v) => !NOT_INFINITIVE.has(v) && !/ость$/u.test(v)));
      if (verbs.size >= 3 || /и\/или/i.test(text)) {
        add({ ruleId: "V-singular", kind: "not_singular", severity: "medium", itemId: it.id, match: [...verbs].join(", ") || "и/или",
          reason: "несколько действий в одном требовании: каждое нужно проверять отдельно" });
      }
    }
  }

  // Правила из packs/text-rules.json: каждое рождает вопрос.
  for (const r of tr.rules) {
    const re = new RegExp(r.match, "iu");
    items.forEach((it, idx) => {
      const text = firstLine(it.text);
      if (it.text.includes(" | ") || !re.test(text)) return;
      const m = text.match(re)![0];
      if (skip(r, it, idx, items)) return;
      add({ ruleId: r.id, kind: "question", severity: r.severity, itemId: it.id, match: m.trim(),
        reason: `правило ${r.id}`, to: r.to === "по теме пункта" ? topicOwner(it.text) : r.to, questionKind: r.kind,
        question: r.question.replace("{item}", short(it.text)) });
    });
  }

  const sre = new RegExp(tr.suspicious.match, "iu");
  const suspicious = items.filter((i) => sre.test(i.text)).map((i) => i.id);
  return { hits, suspicious };
}

function skip(r: TextRule, it: Item, idx: number, items: Item[]): boolean {
  const t = it.text;
  switch (r.id) {
    case "R-risk": {
      // «Департамент рисков» — название подразделения, не риск.
      if (!/(?<![\p{L}])(риск|угроз|возможны потери|может привести)/iu.test(t.replace(/(департамент|служб\p{L}*|управлени\p{L}*|отдел\p{L}*|комитет\p{L}*)\s+(по\s+)?(управлению\s+)?риск\p{L}*/giu, ""))) return true;
      const next = items[idx + 1]?.text ?? "";
      return /для этого|в таком случае|мер[ыа]|снижается/iu.test(t + "\n" + next);
    }
    case "R-breach": {
      const t1 = firstLine(t);
      // «Клиент может отменить в течение 10 секунд» — разрешение, а не обязательство.
      if (/(?<![\p{L}])мо(жет|гут)(?![\p{L}])/iu.test(t1) && !MODAL.test(t1)) return true;
      const hasNumOrBan = /\d/.test(t1) || /не допускается|запрещ|не должн/iu.test(t1);
      if (r.needsNumberOrProhibition && !hasNumOrBan) return true;
      // Свойство самой системы (доступность %, нагрузка, размер файла, скорость экрана/отчёта) проверяется на приёмке,
      // а не нарушается в работе: вопрос «что если не выполнено» тут шум (M31: W02–W05, W21).
      if (QUALITY.test(t1)) return true;
      // Пункт сам описывает невыполнение: «Если ответ не получен за 30 секунд, …».
      if (BREACH.test(t)) return true;
      const stems = new Set((t.toLowerCase().match(/\p{L}{6,}/gu) ?? []).map((w) => w.slice(0, 6)));
      const kind = paramKind(t1);
      // Нарушение описано: в подпункте (7.1 → 7.1.1), в следующем пункте, в пункте с общим словом
      // или в пункте про тот же вид параметра (время / деньги / проценты).
      return items.some((o, j) => o !== it && BREACH.test(o.text) &&
        (o.id.startsWith(it.id + ".") || j === idx + 1 || (kind !== null && paramKind(o.text) === kind) ||
          (o.text.toLowerCase().match(/\p{L}{6,}/gu) ?? []).some((w) => stems.has(w.slice(0, 6)) && !GENERIC.has(w.slice(0, 6)))));
    }
    case "R-rule-actor":
      return /(?<![\p{L}])(систем\p{L}*|сотрудник\p{L}*|клиент\p{L}*|оператор\p{L}*|рол\p{L}*)/iu.test(t);
    case "R-constraint-how": {
      const t1 = firstLine(t);
      // Только требования («должен», «запрещено», «не допускается»), не описание («сейчас доступно только…»).
      if (!MODAL.test(t1) && !/не допускается|запрещ|не должн/iu.test(t1)) return true;
      if (/\d/.test(t1)) return true; // измеримое требование — это R-breach, а не «как обеспечивается»
      if (/провер\p{L}*|блокир\p{L}*|ограничени\p{L}* в|контрол\p{L}*/iu.test(t) || /HTTPS|TLS|JSON|XML|REST/.test(t)) return true;
      // Механизм описан в другом пункте: там есть «провер/контрол/блокир» и общее слово.
      const stems = new Set((t1.toLowerCase().match(/\p{L}{6,}/gu) ?? []).map((w) => w.slice(0, 6)));
      return items.some((o) => o !== it && /провер|контрол|блокир/iu.test(o.text) &&
        (o.text.toLowerCase().match(/\p{L}{6,}/gu) ?? []).some((w) => stems.has(w.slice(0, 6)) && !GENERIC.has(w.slice(0, 6))));
    }
    default:
      return false;
  }
}

const QUALITY = new RegExp([
  "доступност\\p{L}*[^.;]{0,40}\\d[\\d,.]*\\s*%",
  "одновременн\\p{L}*\\s+(пользовательск\\p{L}*\\s+)?(сесси|пользовател|запрос|подключени)",
  "\\d[\\d\\s.,]*\\s*(КБ|МБ|ГБ|KB|MB|GB)(?![\\p{L}])",
  "(экран|форм[аыу](?![\\p{L}])|формы|списк|список|отч[её]т|страниц|интерфейс)\\p{L}*[^.;]{0,60}(не более|не должн\\p{L}*\\s+превышать|не превыша\\p{L}*)[^.;]{0,20}\\d",
].join("|"), "iu");
const BREACH = /если не|если\s[^.;]{0,80}\sне\s|в случае невыполнения|при превышении|при нарушении|штраф|иначе|сверх срока/iu;
function paramKind(t: string): "time" | "money" | "percent" | null {
  if (/\d[\d\s.,]*\s*(сек|с\b|мин|час|дн|сут|мс)/iu.test(t)) return "time";
  if (/\d[\d\s.,]*\s*(₸|тенге|KZT|тг)/iu.test(t)) return "money";
  if (/\d\s*%/.test(t)) return "percent";
  return null;
}

// Слишком общие слова, по которым пункты «совпадают» всегда.
const GENERIC = new Set(["должен", "должна", "должно", "должны", "операци", "перево", "систем", "клиент", "выполн", "осущес", "необхо", "только"]);

// «по теме пункта» (R-breach): кому задавать вопрос.
export function topicOwner(t: string): string {
  if (/безопас|аутентиф|шифр|PIN|биометр|персональн|журнал/iu.test(t)) return "ИБ";
  if (/секунд|время|доступност|нагрузк|API|сервер|интеграц/iu.test(t)) return "ИТ";
  if (/лимит|сумм|комисси|остат/iu.test(t)) return "Риски";
  return "Бизнес";
}
