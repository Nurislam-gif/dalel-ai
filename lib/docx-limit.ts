// Лимит .docx отдельно от lib/docx.ts: страница проверяет размер до отправки, а lib/docx.ts тянет node:zlib (только сервер).
export const MAX_DOCX_BYTES = 4 * 1024 * 1024; // Vercel принимает тело запроса до 4,5 МБ
