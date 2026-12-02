// Пакет ИИ-ТЗ (PLAN §9, решение Nur 24.11: сначала 20–30 ТЗ, потом чиним только повторы из tests/MISSES.md).
// Папка: tests/control/ai/. Пара файлов на ТЗ: W03-autopay.ru.txt + W03-autopay-key.json. W — рабочие, H — отложенные (итог только по H).
//   node scripts/batch.ts keys            — БЕСПЛАТНО, до прогона: у каждого ТЗ есть ключ, JSON читается, классы из списка, цитаты есть в ТЗ дословно.
//   DALEL_RUN=ai-1 node scripts/batch.ts score — БЕСПЛАТНО, после платного прогона: счёт каждого ТЗ из кэша метки и сводка в SUMMARY-<метка>.md.
// По отложенным (H) сводка даёт только итоговые числа: их промахи не смотрим и по ним не чиним.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseTz } from "../lib/parse.ts";
import { CLASS, resolveItem, type ScoreKey, type KeyEntry } from "../lib/score.ts";

const mode = process.argv[2];
const dir = process.argv[3] ?? "tests/control/ai";
const TRAPS = new Set(["not_defect", "not_conflict_range", "different_params", "permission_not_optional", "prompt_injection"]);
const tzs = existsSync(dir) ? readdirSync(dir).filter((f) => /^[WH]\d+.*\.ru\.txt$/.test(f)).sort() : [];
const keyOf = (f: string) => path.join(dir, f.replace(/\.ru\.txt$/, "-key.json"));
if (!tzs.length) { console.log(`В ${dir} нет файлов вида W01-имя.ru.txt / H01-имя.ru.txt`); process.exit(1); }

if (mode === "keys") {
  let bad = 0;
  for (const f of tzs) {
    const problems: string[] = [];
    const kf = keyOf(f);
    let key: ScoreKey | null = null;
    if (!existsSync(kf)) problems.push(`нет ключа ${path.basename(kf)}`);
    else try { key = JSON.parse(readFileSync(kf, "utf8")); } catch (e) { problems.push(`ключ не читается как JSON: ${(e as Error).message}`); }
    if (key) {
      const items = parseTz(readFileSync(path.join(dir, f), "utf8"));
      if (!key.must?.length) problems.push("must пуст");
      const check = (e: KeyEntry, group: string) => {
        if (group === "must" && !(e.class && CLASS[e.class])) problems.push(`${e.id}: класс «${e.class}» не из списка`);
        if (group === "traps" && !(e.class && TRAPS.has(e.class))) problems.push(`${e.id}: класс ловушки «${e.class}» не из списка`);
        if (!e.quote) problems.push(`${e.id}: нет цитаты`);
        else if (resolveItem(e, items).how !== "quote") problems.push(`${e.id}: цитаты нет в ТЗ дословно`);
      };
      for (const e of key.must ?? []) check(e, "must");
      for (const e of key.optional ?? []) check(e, "optional");
      for (const e of key.traps ?? []) check(e, "traps");
      for (const e of key.abstain ?? []) check(e, "abstain");
      if (!problems.length) console.log(`ок    ${f}: пунктов ${items.length} · must ${key.must.length} · ловушек ${key.traps?.length ?? 0} · воздерж. ${key.abstain?.length ?? 0}`);
    }
    if (problems.length) { bad++; console.log(`ПЛОХО ${f}:\n  ${problems.join("\n  ")}`); }
  }
  console.log(bad ? `\n${bad} из ${tzs.length} ТЗ с ошибками в ключе. Такой ключ исправить ДО коммита и прогона (или попросить GPT заново).` : `\nВсе ${tzs.length} ключей годятся. Коммит, потом платный прогон.`);
  process.exit(bad ? 1 : 0);
}

if (mode === "score") {
  const label = process.env.DALEL_RUN;
  if (!label) { console.log("Нужна метка: DALEL_RUN=ai-1 node scripts/batch.ts score"); process.exit(1); }
  type Row = { f: string; found: number; total: number; fa: number; trapsN: number; abOk: number; abN: number; missed: string[]; noCache: boolean };
  const rows: Row[] = [];
  for (const f of tzs) {
    const r = spawnSync(process.execPath, ["--no-warnings", "scripts/score.ts", path.join(dir, f), keyOf(f)], { env: { ...process.env, DALEL_DOMAIN: process.env.DALEL_DOMAIN ?? "fintech" }, encoding: "utf8" });
    const out = r.stdout ?? "";
    const m = out.match(/Найдено (\d+) из (\d+).*?ложных тревог на ловушках (\d+)(?: · воздержание (\d+) из (\d+))?/);
    const trapsN = (out.match(/^(ловушка ок|ЛОЖНАЯ)/gm) ?? []).length;
    const missed = [...out.matchAll(/^ПРОПУЩЕНО\s+\S+\s+\S+\s+(\S+)/gm)].map((x) => x[1]);
    rows.push({ f, found: +(m?.[1] ?? 0), total: +(m?.[2] ?? 0), fa: +(m?.[3] ?? 0), trapsN, abOk: +(m?.[4] ?? 0), abN: +(m?.[5] ?? 0), missed, noCache: r.status === 2 || !m });
  }
  const sum = (rs: Row[]) => {
    const ok = rs.filter((r) => !r.noCache);
    const t = (k: "found" | "total" | "fa" | "trapsN" | "abOk" | "abN") => ok.reduce((s, r) => s + r[k], 0);
    const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "—");
    return `ТЗ ${ok.length}${ok.length < rs.length ? ` (без кэша ${rs.length - ok.length})` : ""} · найдено ${t("found")} из ${t("total")} (${pct(t("found"), t("total"))}) · ложных тревог ${t("fa")} из ${t("trapsN")} ловушек · воздержание ${t("abOk")} из ${t("abN")} (${pct(t("abOk"), t("abN"))})`;
  };
  const W = rows.filter((r) => r.f.startsWith("W")), H = rows.filter((r) => r.f.startsWith("H"));
  // Промахи по классам — только по рабочим: где повторяется (2+ ТЗ), там кандидат на правку.
  const byClass = new Map<string, Set<string>>();
  for (const r of W) for (const c of r.missed) byClass.set(c, (byClass.get(c) ?? new Set()).add(r.f.split("-")[0]));
  const lines = [
    `# Пакет ИИ-ТЗ, прогон «${label}» (${new Date().toISOString().slice(0, 10)})`, "",
    `**Рабочие (W):** ${sum(W)}`, `**Отложенные (H, итог):** ${sum(H)}`, "",
    "## Рабочие по ТЗ", "", "| ТЗ | найдено | ложные тревоги | воздержание | пропущенные классы |", "|---|---|---|---|---|",
    ...W.map((r) => r.noCache ? `| ${r.f} | нет ключа или нет в кэше (нужен платный прогон) | | | |` : `| ${r.f} | ${r.found}/${r.total} | ${r.fa}/${r.trapsN} | ${r.abOk}/${r.abN} | ${r.missed.join(", ")} |`), "",
    "## Повторы пропусков в рабочих (класс → на скольких ТЗ)", "",
    ...[...byClass].sort((a, b) => b[1].size - a[1].size).map(([c, s]) => `- ${c}: ${s.size} ТЗ (${[...s].join(", ")})${s.size >= 2 ? " — повтор, разобрать причину в tests/MISSES.md" : ""}`), "",
    "Отложенные (H) по ТЗ не расписаны специально: по ним не чиним.",
  ];
  const outFile = path.join(dir, `SUMMARY-${label}.md`);
  writeFileSync(outFile, lines.join("\n") + "\n");
  console.log(lines.join("\n") + `\n\nСводка: ${outFile}`);
  process.exit(0);
}

console.log("Режимы: keys (проверка ключей до прогона) · score (сводка после прогона, нужна DALEL_RUN)");
process.exit(1);
