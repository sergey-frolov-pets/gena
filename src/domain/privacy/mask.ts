/**
 * Маскирование находок (M3): значение заменяется типом в квадратных скобках.
 *
 * Квадратные скобки, а не `⟦…⟧`: последние заняты справочником токенов, и
 * `⟦сумма⟧` выглядел бы как токен, которого нет в справочнике. `[сумма]`
 * агент читает как «здесь было число», а подсветка композера не пытается
 * искать его в справочнике.
 */

import type { Finding, FindingType } from "@/domain/privacy/detect";

export const MASK_LABEL: Record<FindingType, string> = {
  person: "имя",
  address: "адрес",
  money: "сумма",
  date: "дата",
  card: "карта",
  phone: "телефон",
  email: "почта",
  account: "счёт",
};

export function maskFor(type: FindingType): string {
  return `[${MASK_LABEL[type]}]`;
}

export interface MaskResult {
  text: string;
  /** Сколько фрагментов скрыто. */
  hidden: number;
}

/**
 * Заменяет находки масками. `types` ограничивает, какие типы скрывать:
 * снятая в панели галочка означает «этот тип оставить как есть».
 */
export function maskText(
  text: string,
  findings: readonly Finding[],
  types?: ReadonlySet<FindingType>,
): MaskResult {
  const chosen = types ? findings.filter((f) => types.has(f.type)) : findings;
  if (!chosen.length) return { text, hidden: 0 };

  let out = "";
  let cursor = 0;
  for (const finding of [...chosen].sort((a, b) => a.start - b.start)) {
    if (finding.start < cursor) continue;
    out += text.slice(cursor, finding.start);
    out += maskFor(finding.type);
    cursor = finding.end;
  }
  out += text.slice(cursor);
  return { text: out, hidden: chosen.length };
}

/**
 * Превью значения для панели: форма видна, само значение — почти нет.
 *
 * Последние две цифры остаются открытыми: по ним Сергей узнаёт фрагмент,
 * а скриншот панели или чужой взгляд на экран не выдаёт вклад целиком.
 * Почта сохраняет домен — так понятно, о каком адресе речь.
 */
export function maskValuePreview(value: string): string {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "•••";
  const at = text.indexOf("@");
  if (at > 0) return `${"•".repeat(Math.min(at, 6))}${text.slice(at)}`;
  if (!/\d/.test(text)) return "•".repeat(Math.min(10, Math.max(3, text.length)));
  let keep = 2;
  let out = "";
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (!/\d/.test(ch)) out = ch + out;
    else if (keep > 0) {
      out = ch + out;
      keep -= 1;
    } else out = `•${out}`;
  }
  return out;
}

/** Превью находки: имена и адреса не показываем даже частично. */
export function maskPreview(type: FindingType, value: string): string {
  const text = String(value ?? "").trim();
  if (type === "person" || type === "address") {
    return "•".repeat(Math.min(10, Math.max(3, text.length)));
  }
  return maskValuePreview(text);
}
