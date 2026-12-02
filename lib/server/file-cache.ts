// Кэш ответов ИИ (только сервер). Ключ — sha256 текста ТЗ, проверки, версии промпта и модели.
// Локально: .cache/ai в папке проекта. На Vercel (env VERCEL) писать можно только в /tmp → /tmp/ai (живёт, пока жив инстанс).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Cache } from "../check-ai.ts";

export const defaultCacheDir = () => (process.env.VERCEL ? path.join("/tmp", "ai") : path.join(process.cwd(), ".cache", "ai"));

export function fileCache(dir = defaultCacheDir()): Cache {
  return {
    get: async (k) => {
      try { return await readFile(path.join(dir, `${k}.json`), "utf8"); } catch { return null; }
    },
    // Ошибка записи кэша не должна ронять проверку и терять уже оплаченный ответ ИИ.
    set: async (k, v) => {
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, `${k}.json`), v);
      } catch (e) {
        console.warn(`кэш ИИ не записан (${dir}): ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}
