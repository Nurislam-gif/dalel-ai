// Контрольные прогоны (PLAN §9): у каждой метки свой кэш, прогон 2 не видит ответов прогона 1, файлы прогона 1 не меняются,
// повтор той же метки воспроизводится из её кэша без вызовов ИИ, стоимость считается по прогону. ИИ подставной, $0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyze } from "./pipeline.ts";
import { fileCache } from "./server/file-cache.ts";
import { runPaths } from "./server/run-dir.ts";
import type { CallModel } from "./check-ai.ts";

const j = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const packs = { general: j("packs/general.json"), fintech: j("packs/fintech.json"), vagueWords: j("packs/vague-words.json"), textRules: j("packs/text-rules.json") };
const text = readFileSync("tests/TZ-test-p2p.md", "utf8");
// Подставной ИИ: пустой ответ проверки и «не противоречие» для подтверждения; 1000 токенов на вызов.
function fakeAi() {
  const box = { calls: 0 };
  const call: CallModel = async (body) => {
    box.calls++;
    const confirm = JSON.stringify(body).includes("contradiction_answer");
    return { content: confirm ? '{"sameParameter":false,"sameCondition":false,"evidence":"тест"}' : '{"parts":[],"suspiciousText":[]}', inTok: 1000, outTok: 0, model: "gpt-4.1" };
  };
  return { call, box };
}
const snapshot = (dir: string) => readdirSync(dir).sort().map((f) => `${f}:${readFileSync(path.join(dir, f), "utf8")}`).join("\n");

test("контрольный прогон: метки не делят кэш, прогон 1 не меняется, повтор метки воспроизводится бесплатно", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "dalel-run-"));
  const r1 = runPaths("ctrl-1", "tests/TZ-test-p2p.md", root), r2 = runPaths("ctrl-2", "tests/TZ-test-p2p.md", root);
  assert.notEqual(r1.cacheDir, r2.cacheDir);

  const ai1 = fakeAi();
  const a1 = await analyze(text, "fintech", packs as never, { call: ai1.call, model: "gpt-4.1", cache: fileCache(r1.cacheDir) });
  assert.ok(ai1.box.calls > 0);
  const before = snapshot(r1.cacheDir);

  const ai2 = fakeAi();
  const a2 = await analyze(text, "fintech", packs as never, { call: ai2.call, model: "gpt-4.1", cache: fileCache(r2.cacheDir) });
  assert.equal(ai2.box.calls, ai1.box.calls, "прогон 2 должен заново спросить ИИ, а не взять ответы прогона 1");
  assert.equal(snapshot(r1.cacheDir), before, "файлы прогона 1 не должны меняться");
  assert.ok(a1.costUsd > 0 && a2.costUsd > 0, "стоимость считается по каждому прогону");

  const ai3 = fakeAi();
  const a3 = await analyze(text, "fintech", packs as never, { call: ai3.call, model: "gpt-4.1", cache: fileCache(r1.cacheDir) });
  assert.equal(ai3.box.calls, 0, "повтор метки — только из её кэша");
  assert.equal(a3.costUsd, 0);
  assert.deepEqual(a3.rows.map((r) => r.state), a1.rows.map((r) => r.state));
});

test("метка прогона: только безопасные символы", () => {
  assert.throws(() => runPaths("../ai", "x.md"));
  assert.throws(() => runPaths("", "x.md"));
  assert.ok(runPaths("ctrl-1.v1", "tests/TZ-x.md", "/r").outFile.endsWith("/r/.cache/control/ctrl-1.v1/TZ-x.md.json"));
});
