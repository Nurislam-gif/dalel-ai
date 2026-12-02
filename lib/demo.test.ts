// Демо не ломается (PLAN §1): сохранённый прогон совпадает с тестовым ТЗ, промптом и пакетами. Иначе — npm run save-demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PROMPT_VERSION } from "./prompts.ts";

const demo = JSON.parse(readFileSync("demo/p2p.json", "utf8"));
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const again = "демо устарело: npm run save-demo";

test("демо: тот же текст ТЗ, промпт и пакеты", () => {
  assert.equal(createHash("sha256").update(readFileSync(demo.file, "utf8")).digest("hex"), demo.sha256, again);
  assert.equal(createHash("sha256").update(demo.text).digest("hex"), demo.sha256);
  assert.equal(demo.promptVersion, PROMPT_VERSION, again);
  assert.deepEqual(demo.packs, { general: json("packs/general.json").version, fintech: json("packs/fintech.json").version }, again);
});

test("демо: полный прогон без «не проверено» из-за пустого кэша", () => {
  const r = demo.response;
  assert.ok(r.summary, "нет итога");
  assert.ok(r.results.length > 20);
  assert.ok(!r.results.some((x: { error?: string }) => x.error === "нет в кэше"));
});
