// .docx → текст ТЗ. Без ИИ и без платных вызовов: только распаковка и разбор XML (lib/docx.ts).
// Текст возвращается в поле ввода, дальше всё идёт тем же путём, что и вставка руками.
import { docxToText, DocxError, MAX_DOCX_BYTES } from "@/lib/docx.ts";
import { dropKazakh } from "@/lib/kazakh.ts";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") return Response.json({ error: "Файл не передан" }, { status: 400 });
  if (!/\.docx$/i.test(file.name)) return Response.json({ error: "Нужен файл .docx (PDF и .doc не поддерживаются)" }, { status: 400 });
  if (file.size > MAX_DOCX_BYTES) return Response.json({ error: "Файл больше 4 МБ" }, { status: 413 });
  try {
    const r = docxToText(new Uint8Array(await file.arrayBuffer()));
    if (!r.text.trim()) return Response.json({ error: "В файле нет текста (возможно, только картинки или скан)" }, { status: 422 });
    // Двуязычное ТЗ: в поле идёт русская часть, полный текст — чтобы страница могла вернуть казахскую (Nur 30.11).
    const kz = dropKazakh(r.text);
    return Response.json({ ...r, text: kz.text, kazakhLines: kz.removedLines, full: kz.removedLines ? r.text : undefined });
  } catch (e) {
    if (e instanceof DocxError) return Response.json({ error: e.message }, { status: 422 });
    return Response.json({ error: "Не удалось прочитать .docx" }, { status: 422 });
  }
}
