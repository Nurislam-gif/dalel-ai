// Проверка ответа адресата (цикл ответа). Один вызов ИИ на нажатие «Проверить ответ», ~$0,005. Ключ только на сервере.
import { openAiCaller } from "@/lib/check-ai.ts";
import { checkAnswer } from "@/lib/answer.ts";
import { parseTz } from "@/lib/parse.ts";
import { fileCache } from "@/lib/server/file-cache.ts";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_CHARS = 200_000, MAX_ANSWER = 8_000;
type Body = { text?: string; question?: string; to?: string; by?: string; expected?: string[]; itemIds?: string[]; answer?: string };

export async function POST(req: Request) {
  const key = process.env.OPENAI_API_KEY ?? "";
  if (!key.startsWith("sk-")) return Response.json({ error: "Нет ключа OpenAI в .env.local на сервере" }, { status: 500 });
  const b = (await req.json().catch(() => null)) as Body | null;
  const text = b?.text ?? "", answer = (b?.answer ?? "").trim();
  if (!text.trim() || text.length > MAX_CHARS) return Response.json({ error: "Нет текста ТЗ" }, { status: 400 });
  if (!answer) return Response.json({ error: "Пустой ответ" }, { status: 400 });
  if (answer.length > MAX_ANSWER) return Response.json({ error: `Ответ длиннее ${MAX_ANSWER} символов` }, { status: 400 });
  const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  const model = process.env.DALEL_MODEL ?? "gpt-4.1";
  const r = await checkAnswer(
    { question: String(b?.question ?? ""), to: String(b?.to ?? ""), by: String(b?.by ?? b?.to ?? ""), expected: strs(b?.expected), itemIds: strs(b?.itemIds), answer },
    parseTz(text), { call: openAiCaller(key), model, cache: fileCache() },
  );
  return Response.json({ ...r, answer, model });
}
