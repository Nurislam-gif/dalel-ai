// Двуязычные ТЗ (госзакупки РК): казахская и русская версии в одном файле. Проверяем русскую (Nur 30.11: «удали казахскую половину»).
// Казахский узнаём по буквам, которых нет в русском (ә ғ қ ң ө ұ ү һ і): в казахском тексте их ~8% кириллицы, в русском 0–2%.
// Короткая казахская строка («2.9. Касса;», «Жалпы ережелер») таких букв может не иметь, а русская — иметь
// («г. Қарағанды»). Поэтому решаем не по строке, а по окну соседних строк (±WIN) и убираем только сплошные блоки
// от MIN_BLOCK строк. Строки без букв (пустые, номера) внутри блока уходят вместе с ним. Если русских строк почти нет — не трогаем.
const KZ = /[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/g;
const CYR = /[а-яёәғқңөұүһіА-ЯЁӘҒҚҢӨҰҮҺІ]/g;
const MIN_BLOCK = 5;
const MIN_SHARE = 0.03;
const WIN = 3;
const LONG = 40;

// Доля казахских букв в окне строк вокруг i (только строки с буквами).
function kzShare(kz: number[], cyr: number[], i: number): number {
  let a = 0, b = 0;
  for (let k = Math.max(0, i - WIN); k <= Math.min(kz.length - 1, i + WIN); k++) { a += kz[k]; b += cyr[k]; }
  return b ? a / b : 0;
}

export type KzSplit = { text: string; removedLines: number; removed: string };

export function dropKazakh(src: string): KzSplit {
  const lines = src.split("\n");
  const kz = lines.map((l) => l.match(KZ)?.length ?? 0), cyr = lines.map((l) => l.match(CYR)?.length ?? 0);
  // Длинная строка (от LONG букв) совсем без казахских букв — русская, остальные решает окно. Так граница «казахский → русский» не съедает русский заголовок.
  const kind = lines.map((l, i) => (!/\p{L}/u.test(l) ? "none" : cyr[i] >= LONG && !kz[i] ? "ru" : kzShare(kz, cyr, i) >= MIN_SHARE ? "kz" : "ru"));
  const drop = new Array<boolean>(lines.length).fill(false);
  for (let i = 0; i < lines.length; ) {
    if (kind[i] !== "kz") { i++; continue; }
    let j = i, n = 0, long = 0, end = i;
    while (j < lines.length && kind[j] !== "ru") {
      if (kind[j] === "kz") { n++; end = j; if (cyr[j] >= LONG) long++; }
      j++;
    }
    // Нужны и длинные казахские фразы: список коротких казахских названий («- г. Қарағанды;») внутри русского ТЗ — не блок.
    if (n >= MIN_BLOCK && long >= 2) for (let k = i; k <= end; k++) drop[k] = true;
    i = j;
  }
  const ruLeft = lines.filter((l, i) => !drop[i] && kind[i] === "ru").length;
  const removedLines = drop.filter((d, i) => d && kind[i] !== "none").length;
  if (!removedLines || ruLeft < MIN_BLOCK) return { text: src, removedLines: 0, removed: "" };
  return {
    text: lines.filter((_, i) => !drop[i]).join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    removedLines,
    removed: lines.filter((_, i) => drop[i]).join("\n").trim(),
  };
}
