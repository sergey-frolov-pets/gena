/**
 * Отказ от автоподсказки (M6).
 *
 * «Не скрывать» на находке — решение про конкретное значение, а не про тип.
 * Повторно предлагать его в этом диалоге не нужно: человек один раз сказал,
 * что это не секрет.
 *
 * В хранилище попадает только хеш нормализованного значения: сам текст
 * отказа (сумма, номер карты) не сохраняется. Нет Web Crypto — набор отказов
 * не работает, но и открытых значений в хранилище не появляется.
 */

import type { TextStore } from "@/domain/turn/draft";
import { readStoredText, writeStoredText } from "@/domain/turn/draft";

import { valueKey } from "@/domain/privacy/autotoken";
import type { Finding } from "@/domain/privacy/detect";

/** Сколько отказов помнить на диалог: дальше вытесняются самые старые. */
export const DECLINED_LIMIT = 500;

const DIGEST_BYTES = 8;

/**
 * Стабильный хеш значения. Ключ нормализуется как в дедупе (`valueKey`),
 * поэтому «1 200 ₽» и «1200 ₽» дают один хеш.
 */
export async function valueHash(value: string): Promise<string> {
  const key = valueKey(value);
  if (!key) return "";
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (!subtle) return "";
  try {
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(key));
    return Array.from(new Uint8Array(digest).slice(0, DIGEST_BYTES))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return "";
  }
}

/**
 * Хеш точной формы: «8 999» и «8999» дают разные хеши.
 *
 * Игнор автоподсветки — про конкретное написание в конкретном месте, а не про
 * значение целиком, поэтому нормализация здесь не нужна и вредна.
 */
export async function formHash(value: string): Promise<string> {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (!subtle) return "";
  try {
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(digest).slice(0, DIGEST_BYTES))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return "";
  }
}

/**
 * Кэш хешей точных форм: повторный lookup без digest.
 *
 * `next === null` — кэш не менялся (пустое значение, промах crypto или hit).
 * Иначе вернули новый Map с добавленной записью (иммутабельно для Vue ref).
 */
export async function indexFormHash(
  cache: ReadonlyMap<string, string>,
  raw: string,
): Promise<{ hash: string; next: Map<string, string> | null }> {
  if (!raw) return { hash: "", next: null };
  const known = cache.get(raw);
  if (known) return { hash: known, next: null };
  const hash = await formHash(raw);
  if (!hash) return { hash: "", next: null };
  const next = new Map(cache);
  next.set(raw, hash);
  return { hash, next };
}

/** Разобрать сохранённый набор. Мусор и старый формат — пустой набор. */
export function parseDeclined(raw: string | null | undefined): Set<string> {
  if (!raw) return new Set();
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return new Set();
    return new Set(list.filter((item): item is string => typeof item === "string" && item.length >= 8));
  } catch {
    return new Set();
  }
}

/** Сериализовать набор, оставив только последние `DECLINED_LIMIT` записей. */
export function serializeDeclined(set: ReadonlySet<string>): string {
  if (!set.size) return "";
  return JSON.stringify([...set].slice(-DECLINED_LIMIT));
}

export function readDeclinedSet(
  storage: Pick<TextStore, "getItem">,
  key: string,
): Set<string> {
  return parseDeclined(readStoredText(storage, key));
}

export function writeDeclinedSet(
  storage: TextStore,
  key: string,
  set: ReadonlySet<string>,
): void {
  writeStoredText(storage, key, serializeDeclined(set));
}

/**
 * Убрать находки, от которых человек уже отказался. Хеши считаются здесь,
 * а не в планировщике: планировщик остаётся чистым и синхронным.
 */
export async function keepDeclinedAway(
  findings: readonly Finding[],
  declined: ReadonlySet<string>,
): Promise<Finding[]> {
  if (!declined.size || !findings.length) return [...findings];
  const kept: Finding[] = [];
  for (const finding of findings) {
    const hash = await valueHash(finding.value);
    if (!hash || !declined.has(hash)) kept.push(finding);
  }
  return kept;
}
