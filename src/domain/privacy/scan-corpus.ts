/**
 * Корпус щита и merge хитов перед send: черновик + сообщения ленты.
 *
 * Чистые хелперы без DOM/Vue: `runCheck` и `prepareSendCheck` собирают
 * тексты и отфильтровывают сырые `⟦…⟧`, а send-check сохраняет ручные
 * open/ignored хиты композера, если диапазон ещё на месте.
 */

import { parseTokens } from "@/domain/token/format";
import { soleTokenName } from "@/domain/privacy/panel-name";
import type { FindingHit } from "@/domain/privacy/session-findings";

/** Один фрагмент корпуса для скана: композер или сообщение. */
export interface ScanCorpusItem {
  source: "composer" | "message";
  messageId?: string;
  text: string;
}

/**
 * Корпус LLM для щита: черновик всегда первый, затем непустые сообщения.
 *
 * Пустые `content` пропускаем — скан по пробелам только шумит.
 */
export function buildPrivacyScanCorpus(
  draft: string,
  messages: readonly { id: string; content?: string }[],
): ScanCorpusItem[] {
  const texts: ScanCorpusItem[] = [{ source: "composer", text: String(draft ?? "") }];
  for (const message of messages) {
    const content = message.content ?? "";
    if (!content.trim()) continue;
    texts.push({ source: "message", messageId: message.id, text: content });
  }
  return texts;
}

/**
 * Значение — ровно один канонический токен `⟦имя⟧` (не кандидат на новое имя).
 *
 * Совпадает с фильтром в `runCheck` / `prepareSendCheck`: и `soleTokenName`,
 * и случай, когда parseTokens видит raw === value.
 */
export function isTokenLiteralValue(value: string): boolean {
  const raw = String(value ?? "");
  if (!raw) return false;
  if (soleTokenName(raw)) return true;
  return parseTokens(raw).some((token) => token.raw === raw);
}

/** Убрать хиты, которые уже являются сырым токеном в тексте. */
export function withoutTokenLiteralHits<T extends { value: string }>(
  hits: readonly T[],
): T[] {
  return hits.filter((hit) => !isTokenLiteralValue(hit.value));
}

/**
 * Ручные composer-хиты, чей диапазон ещё совпадает с текстом.
 *
 * Tokenized не тащим: они не open-находки. Чужой id у auto не дублируем.
 */
export function keepValidManualComposerHits(
  hits: readonly FindingHit[],
  text: string,
): FindingHit[] {
  const source = String(text ?? "");
  return hits.filter((hit) => {
    if (hit.source !== "composer" || hit.origin !== "manual") return false;
    if (hit.status === "tokenized") return false;
    if (hit.end > source.length) return false;
    return source.slice(hit.start, hit.end) === hit.value;
  });
}

/**
 * Свежие auto-хиты + уцелевшие ручные (без дублей по id).
 *
 * Порядок: сначала auto (как после скана), затем manual, которых нет в auto.
 */
export function mergeComposerSendHits(
  built: readonly FindingHit[],
  existing: readonly FindingHit[],
  text: string,
): FindingHit[] {
  const keptManual = keepValidManualComposerHits(existing, text);
  const autoIds = new Set(built.map((hit) => hit.id));
  return [...built, ...keptManual.filter((hit) => !autoIds.has(hit.id))];
}
