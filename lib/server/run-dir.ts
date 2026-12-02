// Контрольные прогоны (PLAN §9, критерий остановки): каждый прогон с меткой DALEL_RUN живёт в своём каталоге
// .cache/control/<метка>/ — свой кэш ответов ИИ (ai/) и свой файл результата. Прогон 2 не видит ответов прогона 1,
// результат прогона не перезаписывается, повторный запуск той же метки воспроизводит его из её же кэша бесплатно.
import { existsSync } from "node:fs";
import path from "node:path";

export const RUN_LABEL = /^[\w.-]{1,40}$/;

export function runPaths(label: string, file: string, root = process.cwd()) {
  if (!RUN_LABEL.test(label)) throw new Error(`Метка прогона «${label}»: только латиница, цифры, точка, дефис, до 40 знаков`);
  const dir = path.join(root, ".cache", "control", label);
  return { dir, cacheDir: path.join(dir, "ai"), outFile: path.join(dir, `${path.basename(file).replace(/[^\w.-]/g, "_")}.json`) };
}

// Результат с этой меткой уже есть → новый прогон не пишем поверх (воспроизведение — через score с той же меткой).
export const runExists = (outFile: string) => existsSync(outFile);
