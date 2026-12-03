// Проверка по частям через ИИ (PLAN §3 п.5). Один вызов на одну проверку.
// ИИ отвечает про каждую часть; цитаты, статусы частей и проверки решает код (evidence.ts, aggregate.ts).
import type { Item } from "./parse.ts";
import type { Check } from "./applicability.ts";
import { formatForPrompt } from "./parse.ts";
import { CHECK_PROMPT, PROMPT_VERSION, RECHECK_VERSION, checkUserBlock, recheckPrompt } from "./prompts.ts";
import { gateFails } from "./gates.ts";
import { checkQuote } from "./evidence.ts";
import { aggregate, type CheckState, type PartState } from "./aggregate.ts";

export type AiPart = {
  part: string; found: boolean; itemId: string | null; quote: string | null;
  relevant: boolean; sufficient: boolean; note: string | null;
  external?: boolean; // ответ только по ссылке на документ, которого нет в ТЗ (приложение, регламент, спецификация) — с промпта 2026-11-26
};
export type AiAnswer = { parts: AiPart[]; suspiciousText: string[] };

export type PartResult = {
  part: string; state: PartState; itemId: string | null; quote: string | null;
  exists: boolean; relevant: boolean; sufficient: boolean; note: string | null;
  why: string; // почему код поставил такой статус
  recheck?: { relevant: boolean; sufficient: boolean; note: string | null } | null; // ответ перепроверки (critical)
};
export type CheckResult = {
  checkId: string; v: number; state: CheckState; parts: PartResult[];
  suspiciousText: string[]; scannedItemIds: string[];
  model: string; promptVersion: string; cached: boolean; costUsd: number; ms: number; error: string | null;
};

export const RECHECK_SEVERITY = new Set<string>(["critical", "high"]);

// Модель и цены (за 1 млн токенов). Модель — одна строка: DALEL_MODEL.
const PRICES: Record<string, [number, number]> = {
  "gpt-4.1": [2, 8],
  "gpt-4.1-mini": [0.4, 1.6],
};

export type CallModel = (body: unknown) => Promise<{ content: string; inTok: number; outTok: number; model: string }>;
export type Cache = { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void> };

export function openAiCaller(apiKey: string): CallModel {
  return async (body) => {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`OpenAI ${r.status}: ${j?.error?.message ?? "нет текста ошибки"}`);
    return { content: j.choices[0].message.content, inTok: j.usage.prompt_tokens, outTok: j.usage.completion_tokens, model: j.model };
  };
}

const RECHECK_SCHEMA = {
  name: "recheck_answer",
  strict: true,
  schema: {
    type: "object", additionalProperties: false, required: ["relevant", "sufficient", "note"],
    properties: { relevant: { type: "boolean" }, sufficient: { type: "boolean" }, note: { type: ["string", "null"] } },
  },
};

// Строгая схема ответа: модель не может пропустить поле или вернуть лишнее.
const SCHEMA = {
  name: "check_answer",
  strict: true,
  schema: {
    type: "object", additionalProperties: false, required: ["parts", "suspiciousText"],
    properties: {
      parts: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["part", "found", "itemId", "quote", "relevant", "sufficient", "external", "note"],
          properties: {
            part: { type: "string" }, found: { type: "boolean" },
            itemId: { type: ["string", "null"] }, quote: { type: ["string", "null"] },
            relevant: { type: "boolean" }, sufficient: { type: "boolean" }, external: { type: "boolean" }, note: { type: ["string", "null"] },
          },
        },
      },
      suspiciousText: { type: "array", items: { type: "string" } },
    },
  },
};

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function runCheck(
  check: Check, items: Item[], opts: { call: CallModel; model: string; cache?: Cache; recheck?: boolean },
): Promise<CheckResult> {
  const t0 = Date.now();
  const tz = formatForPrompt(items);
  const user = CHECK_PROMPT + checkUserBlock(check.id, check.title, check.parts, tz);
  // Как в ручных тестах: всё одним сообщением, temperature 0.
  const body = {
    model: opts.model, temperature: 0,
    response_format: { type: "json_schema", json_schema: SCHEMA },
    messages: [{ role: "user", content: user }],
  };
  const key = await sha256([PROMPT_VERSION, opts.model, check.id, check.v, tz].join("\u0000"));
  const base = { checkId: check.id, v: check.v, model: opts.model, promptVersion: PROMPT_VERSION, scannedItemIds: items.map((i) => i.id) };

  let answer: AiAnswer | null = null, cached = false, costUsd = 0, error: string | null = null;
  const hit = opts.cache ? await opts.cache.get(key) : null;
  if (hit) {
    answer = JSON.parse(hit);
    cached = true;
  } else {
    for (let attempt = 0; attempt < 2 && !answer; attempt++) { // один повтор
      try {
        const r = await opts.call(body);
        const [pin, pout] = PRICES[opts.model] ?? PRICES["gpt-4.1"];
        costUsd += (r.inTok * pin + r.outTok * pout) / 1e6;
        const a = JSON.parse(r.content) as AiAnswer;
        if (!Array.isArray(a.parts)) throw new Error("в ответе нет parts");
        answer = a;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    if (answer && opts.cache) await opts.cache.set(key, JSON.stringify(answer));
  }

  if (!answer) {
    const parts = check.parts.map((p) => notChecked(p, `ИИ не ответил: ${error}`));
    return { ...base, state: "not_checked", parts, suspiciousText: [], cached, costUsd, ms: Date.now() - t0, error };
  }

  // Части сопоставляем по порядку (промпт требует тот же порядок); лишние отбрасываем, недостающие = не проверено.
  const parts: PartResult[] = check.parts.map((name, i) => {
    const a = answer!.parts[i];
    if (!a) return notChecked(name, "ИИ не ответил про эту часть");
    return judgePart(name, a, items, check.id);
  });

  // Перепроверка critical и high: узкий вопрос по каждой засчитанной части.
  // ВЫКЛЮЧЕНА по умолчанию (18.11): на gpt-4.1 она забраковала 6 верных частей в S1c/S1d и не поймала ни одной ошибки.
  // 03.12 (Nur «1-2», P2): + high — все 7 ложных «Описано» PayFlow были у high (tests/diagnostic-payflow-0312.md §2).
  // Включается только DALEL_RECHECK=1; решение «по умолчанию» — после замера.
  if (opts.recheck && RECHECK_SEVERITY.has(check.severity)) {
    for (const p of parts) {
      if (p.state !== "found" || !p.quote || !p.itemId) continue;
      const item = items.find((i) => i.id === p.itemId)!;
      const prompt = recheckPrompt(check.id, check.title, p.part, item.id, item.text, p.quote);
      const rkey = await sha256([RECHECK_VERSION, opts.model, prompt].join("\u0000"));
      let rc: { relevant: boolean; sufficient: boolean; note: string | null } | null = null;
      const rhit = opts.cache ? await opts.cache.get(rkey) : null;
      if (rhit) rc = JSON.parse(rhit);
      for (let attempt = 0; attempt < 2 && !rc; attempt++) {
        try {
          const r = await opts.call({
            model: opts.model, temperature: 0,
            response_format: { type: "json_schema", json_schema: RECHECK_SCHEMA },
            messages: [{ role: "user", content: prompt }],
          });
          const [pin, pout] = PRICES[opts.model] ?? PRICES["gpt-4.1"];
          costUsd += (r.inTok * pin + r.outTok * pout) / 1e6;
          const x = JSON.parse(r.content);
          if (typeof x.relevant !== "boolean" || typeof x.sufficient !== "boolean") throw new Error("неверный ответ перепроверки");
          rc = x;
          if (opts.cache) await opts.cache.set(rkey, JSON.stringify(x));
        } catch { /* второй попытки нет → неоднозначно ниже */ }
      }
      p.recheck = rc;
      if (!rc) {
        // Ошибка вызова (429, сеть) — не «снято»: перепроверки не было (03.12, W01: 24 «снято» при $0 из-за 429).
        p.state = "not_checked";
        p.why = "перепроверка не ответила (ошибка вызова): засчитать без неё нельзя";
      } else if (!rc.relevant || !rc.sufficient) {
        p.state = "ambiguous";
        p.why = `перепроверка не согласна (${!rc.relevant ? "цитата не про эту часть" : "тема без механизма"}): ${rc.note ?? ""}`.trim();
      }
    }
  }
  return {
    ...base, state: aggregate(parts.map((p) => p.state)), parts,
    suspiciousText: answer.suspiciousText ?? [], cached, costUsd, ms: Date.now() - t0, error: null,
  };
}

function notChecked(part: string, why: string): PartResult {
  return { part, state: "not_checked", itemId: null, quote: null, exists: false, relevant: false, sufficient: false, note: null, why };
}

const EMPTY_VALUE = /^[^:—–-]{1,60}[:—–-]\s*(?:[—–-]|tbd|n\/a|нет данных|будет (?:уточнено|определено)(?: позднее| позже)?)?\s*\.?\s*$/iu;

export function judgePart(part: string, a: AiPart, items: Item[], checkId = ""): PartResult {
  const common = { part, note: a.note, relevant: a.relevant, sufficient: a.sufficient };
  if (!a.found || !a.quote) {
    return { ...common, state: "not_found", itemId: null, quote: null, exists: false, why: "ИИ: в ТЗ нет; ИИ видел все пункты" };
  }
  const q = checkQuote(a.quote, a.itemId, items);
  if (!q.exists) {
    return { ...common, state: "not_checked", itemId: a.itemId, quote: a.quote, exists: false, why: "цитата не подтвердилась: такого текста в ТЗ нет" };
  }
  const out = { ...common, itemId: q.itemId, quote: a.quote, exists: true };
  // Ответ есть только в документе, которого нет в тексте ТЗ: честный итог — «не проверено», а не «описано» (M17, M37).
  if (a.external) return { ...out, state: "not_checked", why: "ответ только по ссылке на документ, которого нет в ТЗ: проверить по тексту нельзя" };
  // «Согласующие: —», «Срок: будет уточнено» — поле есть, значения нет: это не ответ на часть.
  if (EMPTY_VALUE.test(a.quote.replace(/^\s*\[[^\]]{1,20}\]\s*/, ""))) return { ...out, state: "not_found", why: "в пункте поле без значения" };
  if (!a.relevant) return { ...out, state: "not_found", why: "цитата есть, но она не про эту часть" };
  if (q.truncated) return { ...out, state: "partial", why: `цитата отрезала «${q.truncated}» из пункта ${q.itemId}` };
  if (!a.sufficient) return { ...out, state: "partial", why: "тема есть, механизма нет" };
  const gate = gateFails(checkId, part, a.quote);
  if (gate) return { ...out, state: "partial", why: `код-ворота: ${gate}` };
  return { ...out, state: "found", why: "цитата есть в ТЗ, про эту часть, описывает механизм" };
}
