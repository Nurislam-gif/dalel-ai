// Сверка с ключом: npm run score -- A   (или путь к ТЗ и путь к ключу: npm run score -- tests/X.md tests/key-X.json)
// БЕСПЛАТНО: берёт ответы ИИ только из кэша .cache/ai. Если чего-то нет в кэше — не идёт в ИИ, а говорит, какой платный прогон нужен.
// Итог: PASS / FAIL. FAIL, если найдено меньше цели, сработала ловушка или стало хуже прошлого прогона. Решение о коммите — за человеком.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import type { Pack } from "../lib/applicability.ts";
import type { CallModel } from "../lib/check-ai.ts";
import { analyze } from "../lib/pipeline.ts";
import { parseTz } from "../lib/parse.ts";
import { domainFrom } from "../lib/applicability.ts";
import { fileCache } from "../lib/server/file-cache.ts";
import { runPaths } from "../lib/server/run-dir.ts";
import { score, SCORE_METHOD, type ScoreKey } from "../lib/score.ts";

const SETS: Record<string, [string, string]> = { A: ["tests/TZ-test-p2p.md", "tests/key-test-p2p.json"], D: ["tests/TZ-level-C-D.md", "tests/key-level-C-D.json"], K1: ["tests/TZ-level-C-K1.md", "tests/key-level-C-K1.json"] };
const arg = process.argv[2] ?? "A";
const [file, keyFile] = SETS[arg] ?? [arg, process.argv[3]];
if (!keyFile) {
  console.log(`Нет ключа для «${arg}». Есть: ${Object.keys(SETS).join(", ")}, или: npm run score -- <ТЗ.md> <ключ.json>`);
  process.exit(1);
}
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const packs = { general: json("packs/general.json") as Pack, fintech: json("packs/fintech.json") as Pack, vagueWords: json("packs/vague-words.json"), textRules: json("packs/text-rules.json") };
const key = json(keyFile) as ScoreKey;

let misses = 0;
const cacheOnly: CallModel = async () => { misses++; throw new Error("нет в кэше"); };
// DALEL_RUN=<метка> — считать контрольный прогон только из его кэша (PLAN §9); планку рабочего набора не трогаем.
const label = process.env.DALEL_RUN ?? "";
const run = label ? runPaths(label, file) : null;
if (label) console.log(`Контрольный прогон «${label}»: ответы только из ${run!.cacheDir}`);
const a = await analyze(readFileSync(file, "utf8"), domainFrom(process.env.DALEL_DOMAIN, parseTz(readFileSync(file, "utf8")), packs.fintech), packs, { call: cacheOnly, model: process.env.DALEL_MODEL ?? "gpt-4.1", cache: fileCache(run?.cacheDir) });
if (misses) {
  console.log(`\n${misses} ответов ИИ нет в кэше для ${file}. Счёт не считаю: он был бы занижен.`);
  console.log(`Нужен платный прогон: ${label ? `DALEL_RUN=${label} ` : ""}npm run check-all -- ${arg === "A" ? "A" : file}  (после «да»)`);
  process.exit(2);
}

// У контрольного ТЗ два ключа (главный и второе мнение): планка у каждого своя, иначе «хуже прошлого» сравнивает разные ключи.
const keyTag = keyFile.includes("tests/control/") ? `-${keyFile.split("/").pop()!.replace(/\.json$/, "")}` : "";
const last = label ? `${run!.dir}/score-${arg.replace(/[^\w.-]/g, "_")}${keyTag}.json` : `.cache/score-${arg.replace(/[^\w.-]/g, "_")}${keyTag}.json`;
let prev: { found: number } | null = null;
try { prev = json(last); } catch { /* первый прогон */ }
// Контрольный набор (tests/control/, PLAN §9): пункт ищем по цитате, формулировки засчитываем только на своём пункте.
const control = keyFile.includes("tests/control/");
const s = score(key, a, prev, control ? { items: a.items, strict: true } : {});

console.log(`\nКлюч ${keyFile} (v${key.version}) · ТЗ ${file}${key.note ? `\n${key.note}` : ""}\n`);
const line = (tag: string, e: { id: string; item: string; class?: string }, by: string[]) => console.log(`${tag} ${e.id.padEnd(5)} ${e.item.padEnd(12)} ${(e.class ?? "").padEnd(24)} ${by.join(", ")}`);
if (control) console.log("Строгий счёт контрольного набора: пункт по цитате, формулировки — только на своём пункте.\n");
for (const m of s.must) line(m.by.length ? "найдено   " : "ПРОПУЩЕНО ", m.e, m.by);
for (const m of s.optional) line(m.by.length ? "доп. есть " : "доп. нет  ", m.e, m.by);
for (const t of s.traps) line(t.ok ? "ловушка ок" : "ЛОЖНАЯ    ", t.e, t.by);
const HOW = { explicit: "явно «не проверено»", asked: "задан вопрос", silent: "МОЛЧА: пункт никто не процитировал", violated: "" };
for (const x of s.abstain) line(x.ok ? "воздерж.ок" : "ВЫДАЛ ЗА ПРОВЕРЕННОЕ", x.e, x.ok ? [HOW[x.how]] : x.by);
if (s.unresolved.length) console.log(`\nЦитата не найдена в разборе: ${s.unresolved.join("; ")}`);
console.log(`\nНайдено ${s.found} из ${s.total} (цель ${s.target}) · доп. ${s.optional.filter((m) => m.by.length).length} из ${s.optional.length} · ложных тревог на ловушках ${s.falseAlarms} (методика ${SCORE_METHOD}; по v1 — ${s.falseAlarmsV1})${s.abstain.length ? ` · воздержание ${s.abstain.filter((x) => x.ok).length} из ${s.abstain.length} (явно ${s.abstain.filter((x) => x.how === "explicit").length}, вопрос ${s.abstain.filter((x) => x.how === "asked").length}, молча ${s.abstain.filter((x) => x.how === "silent").length})` : ""}${prev ? ` · прошлый прогон: ${prev.found}` : ""}`);
console.log(s.pass ? (s.target === 0 ? "БЕЗ ЦЕЛИ: ключ ИИ, счёт только для сравнения прогонов" : "PASS") : `FAIL: ${s.why.join("; ")}`);
// Планка двигается только вверх: FAIL не перезаписывает прошлый результат.
mkdirSync(".cache", { recursive: true });
if (s.pass || !prev) writeFileSync(last, JSON.stringify({ found: s.found, total: s.total, falseAlarms: s.falseAlarms, at: new Date().toISOString() }));
process.exit(s.pass ? 0 : 1);
