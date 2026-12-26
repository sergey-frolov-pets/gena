/**
 * Свёртка текста для поиска значений справочника.
 *
 * Одно и то же значение приходит в разных написаниях, которые глаз не
 * различает: неразрывный пробел из банка, два пробела из PDF, «й» двумя
 * символами из имени файла на macOS, мягкий перенос из Word, длинное тире.
 * Посимвольное сравнение такие места пропускало, и значение уходило агенту.
 *
 * Свёртка нужна только для сравнения: у каждого символа свёрнутой строки
 * помнится место в исходной, поэтому вырезается ровно то, что стояло в тексте.
 */

export interface FoldedText {
  /** Свёрнутые символы с сохранённым регистром. */
  cased: string[];
  /** Они же в нижнем регистре. */
  lower: string[];
  /** Начало исходного фрагмента для каждого символа. */
  start: number[];
  /** Конец исходного фрагмента для каждого символа. */
  end: number[];
}

/** Невидимые символы: мягкий перенос, нулевые пробелы, метки направления, BOM. */
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/;
const SPACE = /\s/;
const DASH = /[\u2010-\u2015\u2212]/;
/** Символ вместе с комбинируемыми знаками, стоящими за ним. */
const CLUSTER = /[^\p{M}]\p{M}*|\p{M}+/gsu;

function foldChar(char: string): string {
  if (DASH.test(char)) return "-";
  if (char === "ё") return "е";
  if (char === "Ё") return "Е";
  return char;
}

export function foldText(text: string): FoldedText {
  const out: FoldedText = { cased: [], lower: [], start: [], end: [] };
  for (const match of String(text ?? "").matchAll(CLUSTER)) {
    const raw = match[0];
    const from = match.index;
    const to = from + raw.length;
    if (INVISIBLE.test(raw[0])) continue;
    if (SPACE.test(raw[0])) {
      const last = out.cased.length - 1;
      // Пробельная серия — один пробел, растянутый на всю серию.
      if (last >= 0 && out.cased[last] === " ") {
        out.end[last] = to;
        continue;
      }
      out.cased.push(" ");
      out.lower.push(" ");
      out.start.push(from);
      out.end.push(to);
      continue;
    }
    for (const char of raw.length > 1 ? raw.normalize("NFC") : raw) {
      const folded = foldChar(char);
      out.cased.push(folded);
      out.lower.push(folded.toLowerCase());
      out.start.push(from);
      out.end.push(to);
    }
  }
  return out;
}
