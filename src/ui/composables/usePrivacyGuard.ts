/**
 * Щит приватности: разовая проверка ПД по клику, хиты, игнор в сессии.
 *
 * Непрерывный autoOn и молчаливый fixOutgoing убраны (план rev.4).
 * Щит включает защищённый режим (снаружи) и вызывает `runCheck` по корпусу
 * LLM (черновик + сообщения). Open-хиты блокируют send через модалку.
 */

import { computed, nextTick, ref, watch, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import type { Finding } from "@/domain/privacy/detect";
import { formHash } from "@/domain/privacy/declined";
import {
  buildHitsFromFindings,
  mergeManualHit,
  nameSuggestions,
  nextOpenIndex,
  openCount,
  openHits,
  panelChips,
  prevOpenIndex,
  remapComposerHits,
  remapSuggestedByHit,
  setHitStatus,
  type FindingHit,
  type HitReplacement,
} from "@/domain/privacy/session-findings";
import {
  autoWordName,
  nameForValue,
  planAutoTokens,
  valueKey,
  type PlannedToken,
} from "@/domain/privacy/autotoken";
import {
  candidateTokenType,
  findingsOfValue,
  planCandidateMask,
} from "@/domain/privacy/candidates";
import { gcAutoTokens } from "@/domain/privacy/gc";
import { formatToken, normalizeTokenName, parseTokens, tokenNameKey } from "@/domain/token/format";
import { isPrivacyModelReady, privacyModel } from "@/lib/privacy/model-settings";
import { scanPrivacy } from "@/lib/privacy/scan";
import { MASK_LABEL } from "@/domain/privacy/mask";
import { loadNameBases, suggestBaseNames } from "@/domain/token/name-bases";
import { entriesForSession, type TokenEntry, type TokenInput } from "@/lib/tokens/registry";
import { rememberFormsForSpans, type FormStore } from "@/lib/tokens/forms";
import { listMessages } from "@/storage/db";
import { draftKey, readStoredText } from "@/domain/turn/draft";
import type { Session } from "@/domain/session";

/** Фрагмент — ровно один канонический токен `⟦имя⟧`. */
function soleTokenName(raw: string): string | null {
  const text = String(raw ?? "");
  const tokens = parseTokens(text);
  if (tokens.length !== 1) return null;
  const only = tokens[0]!;
  if (only.start !== 0 || only.end !== text.length) return null;
  const name = normalizeTokenName(only.name);
  return name || null;
}

/** Имя для панели: без скобок токена и без подстановки сырого значения. */
function cleanSuggestName(raw: string, fallback: string): string {
  const fromBrackets = soleTokenName(raw);
  if (fromBrackets) return fromBrackets;
  const normalized = normalizeTokenName(raw);
  if (normalized && normalized !== raw.trim()) return normalized;
  // Сырое «100 рублей» именем не бывает — берём нейтральный fallback.
  if (!normalized || /\s/.test(normalized) || /^\d/.test(normalized)) return fallback;
  return normalized;
}

export interface PrivacyGuardDeps {
  t: TranslateFn;
  draft: Ref<string>;
  isTokenSession: () => boolean;
  activeSessionId: () => string | null;
  /** Активная сессия: игноры и scope живут на ней. */
  session: () => Session | null | undefined;
  tokenEntries: Ref<TokenEntry[]>;
  messages: Ref<{ id: string; content?: string; role?: string }[]>;
  pendingSessionTokenIds: Ref<string[]>;
  autoGrow: () => void | Promise<void>;
  createAutoTokens: (items: readonly PlannedToken[]) => Promise<TokenEntry[] | null>;
  /** Обновить запись (варианты написания) — как saveToken с id. */
  saveToken: (input: TokenInput) => Promise<TokenEntry | null>;
  removeTokens: (ids: string[]) => Promise<void | number>;
  /** Сохранить хеши игноров в сессии (без значений ПД). */
  saveIgnoredForms: (sessionId: string, hashes: readonly string[]) => Promise<void>;
  historyText: () => string;
  /** Формы вхождений в композере: «Сергея» при ⟦имя1⟧, а не канон. */
  tokenForms: FormStore;
}

export interface HideResult {
  before: string;
  after: string;
  created: TokenEntry[];
  name: string;
}

export function usePrivacyGuard(deps: PrivacyGuardDeps) {
  const hits = ref<FindingHit[]>([]);
  /** Текст композера, на котором построены composer-хиты. */
  const foundText = ref("");
  const activeHitId = ref<string | null>(null);
  const panelName = ref("");
  /** Подпись фрагмента в панели (видимое значение, не `⟦имя⟧`). */
  const panelValue = ref("");
  /** Активный фрагмент — уже токен: панель предлагает снять токенизацию. */
  const panelTokenized = ref(false);
  /** id хита → предложенное чистое имя (без скобок и без сырого value). */
  const suggestedByHit = ref<Map<string, string>>(new Map());
  const modelDown = ref(false);
  let scanSeq = 0;

  const ignoredHashes = computed(() => {
    const session = deps.session();
    return new Set(session?.privacyIgnoredForms ?? []);
  });

  /** Сырая форма → уже проиндексированный хеш (для sync isIgnored). */
  const formHashes = ref<Map<string, string>>(new Map());
  const formsRevision = ref(0);

  function isIgnored(raw: string): boolean {
    formsRevision.value;
    const hash = formHashes.value.get(raw);
    return !!hash && ignoredHashes.value.has(hash);
  }

  async function indexForm(raw: string): Promise<string> {
    if (!raw) return "";
    const known = formHashes.value.get(raw);
    if (known) return known;
    const hash = await formHash(raw);
    if (!hash) return "";
    const next = new Map(formHashes.value);
    next.set(raw, hash);
    formHashes.value = next;
    formsRevision.value += 1;
    return hash;
  }

  const modelOn = computed(() => isPrivacyModelReady(privacyModel.value));
  const shieldHint = computed(() => {
    if (!modelOn.value) return deps.t("chat.tokenMode");
    return modelDown.value ? deps.t("chat.privacy.modelFallback") : deps.t("chat.privacy.modelOn");
  });

  const openList = computed(() => openHits(hits.value));
  const openHitCount = computed(() => openCount(hits.value));
  const activeHit = computed(
    () => hits.value.find((hit) => hit.id === activeHitId.value) ?? null,
  );
  const activeOpenIndex = computed(() => {
    const id = activeHitId.value;
    if (!id) return -1;
    return openList.value.findIndex((hit) => hit.id === id);
  });

  /** Токены диалога: молодые слева (createdAt убывает). */
  const dialogTokenNames = computed(() =>
    entriesForSession(deps.activeSessionId())
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt || b.updatedAt - a.updatedAt)
      .map((entry) => entry.name),
  );

  /** Основы справочника с номером — для чипов и подсказок при печати. */
  const numberedNameBases = computed(() => {
    const hit = activeHit.value;
    const suggested =
      (hit && suggestedByHit.value.get(hit.id)) ||
      cleanSuggestName(panelName.value, "") ||
      undefined;
    const prefer = hit?.type ? MASK_LABEL[hit.type] : "";
    return suggestBaseNames(
      loadNameBases(),
      [...takenNames(), ...(suggested ? [suggested] : []), ...dialogTokenNames.value],
      prefer,
    );
  });

  const chips = computed(() => {
    const hit = activeHit.value;
    const suggested =
      (hit && suggestedByHit.value.get(hit.id)) ||
      cleanSuggestName(panelName.value, "") ||
      undefined;
    return panelChips({
      suggestedName: panelTokenized.value ? undefined : suggested,
      nameBases: numberedNameBases.value,
      dialogTokenNames: dialogTokenNames.value,
    });
  });

  /** Подсказки при вводе имени: справочник + токены диалога. */
  const nameHints = computed(() =>
    panelTokenized.value
      ? []
      : nameSuggestions(panelName.value, numberedNameBases.value, dialogTokenNames.value),
  );

  /** Composer-хиты как спаны для подсветки (open + ignored). */
  const highlightFindings = computed(() => {
    formsRevision.value;
    if (foundText.value !== deps.draft.value) return [];
    return hits.value
      .filter((hit) => hit.source === "composer" && hit.status !== "tokenized")
      .map((hit) => ({
        start: hit.start,
        end: hit.end,
        origin: hit.origin,
        status: hit.status,
      }));
  });

  function takenNames(): string[] {
    return [
      ...deps.tokenEntries.value.map((entry) => entry.name),
      ...suggestedByHit.value.values(),
    ];
  }

  /** Уже выданные имена по valueKey (из подсказок текущих хитов). */
  function assignedByValue(): Map<string, string> {
    const map = new Map<string, string>();
    for (const [id, name] of suggestedByHit.value) {
      const other = hits.value.find((item) => item.id === id);
      if (!other) continue;
      const key = valueKey(other.value);
      if (key && !map.has(key)) map.set(key, name);
    }
    return map;
  }

  function suggestNameFor(
    finding: Finding,
    taken: string[],
    assigned: Map<string, string>,
  ): string {
    return nameForValue(
      finding.value || deps.draft.value.slice(finding.start, finding.end),
      finding.type,
      entriesForSession(deps.activeSessionId()),
      taken,
      assigned,
    );
  }

  function applyPanelForHit(hit: FindingHit, displayValue?: string): void {
    panelTokenized.value = false;
    panelValue.value = displayValue?.trim() || hit.value;
    const known = suggestedByHit.value.get(hit.id);
    if (known) {
      panelName.value = known;
      return;
    }
    const assigned = assignedByValue();
    const taken = takenNames();
    if (hit.type) {
      const name = suggestNameFor(
        {
          type: hit.type,
          start: hit.start,
          end: hit.end,
          value: hit.value,
          confidence: 1,
        },
        taken,
        assigned,
      );
      const next = new Map(suggestedByHit.value);
      next.set(hit.id, name);
      suggestedByHit.value = next;
      panelName.value = name;
      return;
    }
    const key = valueKey(hit.value);
    const reused = key ? assigned.get(key) : undefined;
    const name = reused || autoWordName(taken);
    if (key && !reused) assigned.set(key, name);
    const next = new Map(suggestedByHit.value);
    next.set(hit.id, name);
    suggestedByHit.value = next;
    panelName.value = name;
  }

  async function runCheck(): Promise<void> {
    if (!deps.isTokenSession()) {
      hits.value = [];
      foundText.value = "";
      activeHitId.value = null;
      panelName.value = "";
      panelValue.value = "";
      panelTokenized.value = false;
      return;
    }
    const seq = ++scanSeq;
    const draft = deps.draft.value;
    const texts: Array<{ source: "composer" | "message"; messageId?: string; text: string }> = [
      { source: "composer", text: draft },
    ];
    for (const message of deps.messages.value) {
      const content = message.content ?? "";
      if (!content.trim()) continue;
      texts.push({ source: "message", messageId: message.id, text: content });
    }

    const nextHits: FindingHit[] = [];
    const nextSuggested = new Map<string, string>();
    let anyModelDown = false;
    const taken = [...deps.tokenEntries.value.map((entry) => entry.name)];
    const assigned = new Map<string, string>();

    for (const item of texts) {
      if (!item.text.trim()) continue;
      const outcome = await scanPrivacy(item.text, { model: modelOn.value });
      if (seq !== scanSeq) return;
      if (outcome.modelError === "network" || outcome.modelError === "bad_response") {
        anyModelDown = true;
      }
      for (const finding of outcome.findings) {
        const raw = item.text.slice(finding.start, finding.end) || finding.value;
        await indexForm(raw);
      }
      if (seq !== scanSeq) return;
      // Сырой токен `⟦…⟧` в тексте — не кандидат на новое имя.
      const built = buildHitsFromFindings(item.text, outcome.findings, {
        source: item.source,
        messageId: item.messageId,
        isIgnored,
        origin: "auto",
      }).filter((hit) => !soleTokenName(hit.value) && !parseTokens(hit.value).some((token) => token.raw === hit.value));
      for (const hit of built) {
        if (hit.status === "open" && hit.type) {
          const finding = outcome.findings.find(
            (itemFinding) => itemFinding.start === hit.start && itemFinding.end === hit.end,
          );
          if (finding) {
            const name = suggestNameFor(finding, taken, assigned);
            if (!taken.includes(name)) taken.push(name);
            nextSuggested.set(hit.id, name);
          }
        }
      }
      nextHits.push(...built);
    }

    if (seq !== scanSeq) return;
    modelDown.value = anyModelDown;
    hits.value = nextHits;
    suggestedByHit.value = nextSuggested;
    foundText.value = draft;
    const firstOpen = openHits(nextHits)[0];
    activeHitId.value = firstOpen?.id ?? null;
    if (firstOpen) applyPanelForHit(firstOpen);
    else {
      panelName.value = "";
      panelValue.value = "";
      panelTokenized.value = false;
    }
  }

  function resetCheck(): void {
    scanSeq += 1;
    hits.value = [];
    foundText.value = "";
    activeHitId.value = null;
    panelName.value = "";
    panelValue.value = "";
    panelTokenized.value = false;
    suggestedByHit.value = new Map();
  }

  function selectHit(id: string | null, displayValue?: string): void {
    activeHitId.value = id;
    const hit = hits.value.find((item) => item.id === id);
    if (!hit) {
      panelName.value = "";
      panelValue.value = "";
      panelTokenized.value = false;
      return;
    }
    applyPanelForHit(hit, displayValue);
  }

  function goNext(): void {
    const idx = nextOpenIndex(hits.value, hits.value.findIndex((h) => h.id === activeHitId.value));
    if (idx < 0) return;
    selectHit(hits.value[idx]!.id);
  }

  function goPrev(): void {
    const idx = prevOpenIndex(hits.value, hits.value.findIndex((h) => h.id === activeHitId.value));
    if (idx < 0) return;
    selectHit(hits.value[idx]!.id);
  }

  /**
   * Ручное выделение в композере.
   *
   * `displayValue` — что человек видит (режим значений): в панели показываем
   * его, а не `⟦имя⟧` из черновика. Если выделение — ровно токен, панель
   * переключается на «Отменить токенизацию».
   */
  function pickManual(range: {
    start: number;
    end: number;
    text: string;
    displayValue?: string;
    /** Уже известное имя из справочника — не подставлять «словоN». */
    suggestedName?: string;
  }): void {
    const text = deps.draft.value;
    if (range.end <= range.start) return;
    const raw = range.text || text.slice(range.start, range.end);
    const tokenName = soleTokenName(raw);
    if (tokenName) {
      pickTokenized({
        start: range.start,
        end: range.end,
        name: tokenName,
        displayValue: range.displayValue || tokenName,
      });
      return;
    }
    const value = raw;
    hits.value = mergeManualHit(hits.value, {
      source: "composer",
      start: range.start,
      end: range.end,
      value,
    });
    foundText.value = text;
    panelTokenized.value = false;
    const id = hits.value.find(
      (hit) =>
        hit.source === "composer" &&
        hit.start === range.start &&
        hit.end === range.end &&
        hit.origin === "manual",
    )?.id;
    if (!id) return;
    const suggest = normalizeTokenName(range.suggestedName ?? "") || autoWordName(takenNames());
    const next = new Map(suggestedByHit.value);
    next.set(id, suggest);
    suggestedByHit.value = next;
    selectHit(id, range.displayValue || value);
  }

  /** Выделен уже стоящий токен — панель предлагает снять токенизацию. */
  function pickTokenized(range: {
    start: number;
    end: number;
    name: string;
    displayValue?: string;
  }): void {
    const name = normalizeTokenName(range.name);
    if (!name) return;
    const value = formatToken(name);
    hits.value = mergeManualHit(hits.value, {
      source: "composer",
      start: range.start,
      end: range.end,
      value,
    });
    const hit = hits.value.find(
      (item) =>
        item.source === "composer" && item.start === range.start && item.end === range.end,
    );
    // Токен не «open-находка»: не блокирует send и не входит в ⟨N⟩.
    if (hit) hits.value = setHitStatus(hits.value, hit.id, "tokenized");
    foundText.value = deps.draft.value;
    activeHitId.value = hit?.id ?? null;
    panelTokenized.value = true;
    panelName.value = name;
    panelValue.value = range.displayValue?.trim() || name;
  }

  /** Вернуть значение вместо `⟦имя⟧` в композере. */
  function untokenizeActive(): boolean {
    const hit = activeHit.value;
    if (!hit || hit.source !== "composer") return false;
    const name = soleTokenName(hit.value) || normalizeTokenName(panelName.value);
    if (!name) return false;
    const text = deps.draft.value;
    const token = formatToken(name);
    if (hit.end <= hit.start || text.slice(hit.start, hit.end) !== token) {
      // Диапазон устарел — ищем первое вхождение.
      const at = text.indexOf(token);
      if (at < 0) return false;
      const entry = deps.tokenEntries.value.find(
        (item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      );
      const restored = panelValue.value.trim() || entry?.value || name;
      applyHiddenText(text.slice(0, at) + restored + text.slice(at + token.length));
    } else {
      const entry = deps.tokenEntries.value.find(
        (item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      );
      const restored = panelValue.value.trim() || entry?.value || name;
      applyHiddenText(text.slice(0, hit.start) + restored + text.slice(hit.end));
    }
    if (hit.id) hits.value = hits.value.filter((item) => item.id !== hit.id);
    activeHitId.value = null;
    panelTokenized.value = false;
    panelName.value = "";
    panelValue.value = "";
    foundText.value = deps.draft.value;
    return true;
  }

  async function ignoreActive(): Promise<void> {
    const hit = activeHit.value;
    if (!hit) return;
    const hash = await indexForm(hit.value);
    if (!hash) return;
    const sessionId = deps.activeSessionId();
    const next = new Set(ignoredHashes.value);
    next.add(hash);
    if (sessionId) await deps.saveIgnoredForms(sessionId, [...next]);
    hits.value = setHitStatus(hits.value, hit.id, "ignored");
    const first = openHits(hits.value)[0];
    activeHitId.value = first?.id ?? hit.id;
  }

  async function restoreActive(): Promise<void> {
    const hit = activeHit.value;
    if (!hit) return;
    const hash = await indexForm(hit.value);
    if (!hash) return;
    const sessionId = deps.activeSessionId();
    const next = new Set(ignoredHashes.value);
    next.delete(hash);
    if (sessionId) await deps.saveIgnoredForms(sessionId, [...next]);
    hits.value = setHitStatus(hits.value, hit.id, "open");
    activeHitId.value = hit.id;
  }

  async function createAutoPlan(create: readonly PlannedToken[]): Promise<TokenEntry[] | null> {
    if (!create.length) return [];
    return deps.createAutoTokens(create);
  }

  function applyHiddenText(text: string): void {
    // Сначала foundText: иначе watch(draft) решит, что скан устарел, и сотрёт хиты.
    foundText.value = text;
    deps.draft.value = text;
    void nextTick(() => void deps.autoGrow());
  }

  /**
   * Подтвердить имя для активного хита (и всех точных вхождений формы по умолчанию).
   *
   * Если выбрано имя уже существующего токена («Сергей»), а в тексте другая
   * форма («Сергея») — добавляем её в variants и ставим тот же `⟦Сергей⟧`.
   */
  async function confirmActive(name: string, scope: "all" | "one" = "all"): Promise<HideResult | null> {
    const hit = activeHit.value;
    if (!hit || hit.source !== "composer") return null;
    if (panelTokenized.value) return null;
    const text = deps.draft.value;
    if (foundText.value !== text) return null;
    const trimmed = cleanSuggestName(name, normalizeTokenName(name));
    if (!trimmed) return null;

    const finding = {
      start: hit.start,
      end: hit.end,
      type: hit.type ?? ("person" as const),
      value: hit.value,
      confidence: 1,
    };
    const spans =
      scope === "one"
        ? [{ start: hit.start, end: hit.end, type: finding.type }]
        : findingsOfValue(text, [{ start: hit.start, end: hit.end, type: finding.type, value: hit.value, confidence: 1 }], finding).map(
            (item) => ({ start: item.start, end: item.end, type: item.type }),
          );

    const effectiveSpans =
      spans.length > 0
        ? spans
        : scope === "one"
          ? [{ start: hit.start, end: hit.end, type: finding.type }]
          : collectExact(text, hit.value);

    const sessionEntries = entriesForSession(deps.activeSessionId());
    const plan = planCandidateMask(
      text,
      effectiveSpans,
      trimmed,
      candidateTokenType(finding),
      sessionEntries,
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return null;

    const existing = sessionEntries.find(
      (entry) => tokenNameKey(entry.name) === tokenNameKey(plan.name),
    );
    if (existing) {
      const spelling = hit.value.trim();
      const known = [existing.value, ...(existing.variants ?? [])].some(
        (item) => item.trim().toLocaleLowerCase() === spelling.toLocaleLowerCase(),
      );
      if (!known && spelling) {
        const saved = await deps.saveToken({
          id: existing.id,
          name: existing.name,
          value: existing.value,
          variants: [...(existing.variants ?? []), spelling],
          note: existing.note,
          caseSensitive: existing.caseSensitive,
          sessionId: existing.sessionId,
          shared: existing.shared,
        });
        if (!saved) return null;
      }
    }

    const created = await createAutoPlan(plan.create);
    if (!created) return null;
    // До замены: иначе в режиме значений вместо «Сергея» всплывёт канон «Сергей».
    rememberFormsForSpans(deps.tokenForms, text, plan.name, effectiveSpans);
    const tokenLen = formatToken(plan.name).length;
    const replacements = replacementsFromSpans(text, effectiveSpans, tokenLen);
    applyHiddenText(plan.text);
    // Сдвигаем координаты соседей — иначе подсветка сползает на чужие буквы.
    const remapped = remapComposerHits(hits.value, replacements);
    hits.value = remapped.hits;
    suggestedByHit.value = remapSuggestedByHit(suggestedByHit.value, remapped.idMap);
    foundText.value = plan.text;
    const first = openHits(hits.value)[0];
    activeHitId.value = first?.id ?? null;
    if (first) applyPanelForHit(first);
    else {
      panelName.value = "";
      panelValue.value = "";
      panelTokenized.value = false;
    }
    return { before: text, after: plan.text, created, name: plan.name };
  }

  /** Спаны → замены с обрезкой краёв, как в planCandidateMask. */
  function replacementsFromSpans(
    text: string,
    spans: readonly { start: number; end: number }[],
    insertLen: number,
  ): HitReplacement[] {
    const source = String(text ?? "");
    const out: HitReplacement[] = [];
    const ordered = [...spans]
      .filter((span) => span.end > span.start)
      .sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const span of ordered) {
      if (span.start < cursor) continue;
      const raw = source.slice(span.start, span.end);
      const lead = raw.length - raw.trimStart().length;
      const trail = raw.length - raw.trimEnd().length;
      const from = span.start + lead;
      const to = span.end - trail;
      if (!(to > from)) continue;
      out.push({ start: from, end: to, insertLen });
      cursor = to;
    }
    return out;
  }

  function collectExact(
    text: string,
    value: string,
  ): Array<{ start: number; end: number; type: Finding["type"] }> {
    const spans: Array<{ start: number; end: number; type: Finding["type"] }> = [];
    if (!value) return spans;
    let from = 0;
    while (from <= text.length) {
      const at = text.indexOf(value, from);
      if (at < 0) break;
      spans.push({ start: at, end: at + value.length, type: "person" });
      from = at + value.length;
    }
    return spans;
  }

  /**
   * Перед отправкой: свежий локальный скан композера → хиты и подсветка.
   *
   * Нужен, когда после щита текст меняли: иначе openHitCount от устаревших
   * координат, а подсветка пустая (foundText !== draft). После отмены модалки
   * находки остаются подсвеченными.
   */
  async function prepareSendCheck(): Promise<number> {
    if (!deps.isTokenSession()) return 0;
    const text = deps.draft.value;
    const seq = ++scanSeq;
    const outcome = await scanPrivacy(text, { model: false });
    if (seq !== scanSeq) return openHitCount.value;
    for (const finding of outcome.findings) {
      const raw = text.slice(finding.start, finding.end) || finding.value;
      await indexForm(raw);
    }
    if (seq !== scanSeq) return openHitCount.value;
    const taken = deps.tokenEntries.value.map((entry) => entry.name);
    const nextSuggested = new Map(suggestedByHit.value);
    const built = buildHitsFromFindings(text, outcome.findings, {
      source: "composer",
      isIgnored,
      origin: "auto",
    }).filter(
      (hit) =>
        !soleTokenName(hit.value) &&
        !parseTokens(hit.value).some((token) => token.raw === hit.value),
    );
    const assigned = new Map<string, string>();
    const takenNow = [...taken, ...nextSuggested.values()];
    for (const hit of built) {
      if (hit.status === "open" && hit.type && !nextSuggested.has(hit.id)) {
        const finding = outcome.findings.find(
          (item) => item.start === hit.start && item.end === hit.end,
        );
        if (finding) {
          const name = suggestNameFor(finding, takenNow, assigned);
          if (!takenNow.includes(name)) takenNow.push(name);
          nextSuggested.set(hit.id, name);
        }
      }
    }
    // Сохраняем ручные open/ignored хиты композера, если диапазон ещё на месте.
    const keptManual = hits.value.filter((hit) => {
      if (hit.source !== "composer" || hit.origin !== "manual") return false;
      if (hit.status === "tokenized") return false;
      if (hit.end > text.length) return false;
      return text.slice(hit.start, hit.end) === hit.value;
    });
    const autoIds = new Set(built.map((hit) => hit.id));
    const merged = [
      ...built,
      ...keptManual.filter((hit) => !autoIds.has(hit.id)),
    ];
    hits.value = merged;
    suggestedByHit.value = nextSuggested;
    foundText.value = text;
    const first = openHits(merged)[0];
    if (first) {
      activeHitId.value = first.id;
      applyPanelForHit(first);
    } else if (!activeHit.value || activeHit.value.source !== "composer") {
      activeHitId.value = null;
      panelName.value = "";
      panelValue.value = "";
      panelTokenized.value = false;
    }
    return openCount(merged);
  }

  /** Скрыть все open composer-хиты перед отправкой (кнопка модалки). */
  async function hideOpenOutgoing(text: string): Promise<{ text: string; ok: boolean }> {
    const openComposer = hits.value.filter(
      (hit) => hit.source === "composer" && hit.status === "open",
    );
    // Пересканируем текст локально — черновик мог измениться.
    const outcome = await scanPrivacy(text, { model: false });
    const allowed = outcome.findings.filter((finding) => {
      const raw = text.slice(finding.start, finding.end);
      return !isIgnored(raw);
    });
    // Если хитов сессии нет — всё равно маскируем свежий локальный скан.
    const toMask = allowed.length ? allowed : [];
    if (!toMask.length && !openComposer.length) return { text, ok: true };
    const plan = planAutoTokens(
      text,
      toMask.length ? toMask : openComposer.map((hit) => ({
        start: hit.start,
        end: hit.end,
        type: hit.type ?? "person",
        value: hit.value,
        confidence: 1,
      })),
      null,
      entriesForSession(deps.activeSessionId()),
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return { text, ok: true };
    if (plan.create.length) {
      const created = await deps.createAutoTokens(plan.create);
      if (!created) return { text, ok: false };
    }
    hits.value = hits.value.map((hit) =>
      hit.source === "composer" && hit.status === "open"
        ? { ...hit, status: "tokenized" as const }
        : hit,
    );
    return { text: plan.text, ok: true };
  }

  async function collectAutoTokens(sessionId: string): Promise<void> {
    try {
      const history = await listMessages(sessionId);
      const draftText = readStoredText(window.localStorage, draftKey(sessionId));
      const ids = gcAutoTokens(deps.tokenEntries.value, sessionId, [
        ...history.map((message) => message.content ?? ""),
        draftText,
      ]);
      if (ids.length) await deps.removeTokens(ids);
    } catch {
      // Уборка не критична.
    }
  }

  watch(
    () => deps.activeSessionId(),
    () => {
      resetCheck();
      formHashes.value = new Map();
    },
  );

  // Черновик уехал от скана — координаты лгут: сбрасываем хиты, иначе
  // подсветка мигает/пусто, а send всё ещё видит старый openHitCount.
  watch(deps.draft, (value) => {
    if (!foundText.value || foundText.value === value) return;
    hits.value = [];
    foundText.value = "";
    activeHitId.value = null;
    panelName.value = "";
    panelValue.value = "";
    panelTokenized.value = false;
  });

  // Совместимость со старыми вызовами ChatView: candidates из open composer hits.
  const candidates = computed(() => {
    formsRevision.value;
    if (foundText.value !== deps.draft.value) return [];
    const byKey = new Map<string, { key: string; value: string; name: string; start: number; end: number; count: number; ignored: boolean; type: Finding["type"] }>();
    for (const hit of hits.value) {
      if (hit.source !== "composer" || hit.status === "tokenized") continue;
      const key = valueKey(hit.value) || hit.value;
      const known = byKey.get(key);
      if (known) {
        known.count += 1;
        continue;
      }
      byKey.set(key, {
        key,
        value: hit.value,
        name: panelName.value || hit.value.slice(0, 24),
        start: hit.start,
        end: hit.end,
        count: 1,
        ignored: hit.status === "ignored",
        type: hit.type ?? "person",
      });
    }
    return [...byKey.values()];
  });

  return {
    hits,
    highlightFindings,
    foundText,
    openHitCount,
    activeHit,
    activeOpenIndex,
    activeHitId,
    panelName,
    panelValue,
    panelTokenized,
    chips,
    nameHints,
    candidates,
    isIgnored,
    runCheck,
    resetCheck,
    selectHit,
    goNext,
    goPrev,
    pickManual,
    pickTokenized,
    untokenizeActive,
    ignoreActive,
    restoreActive,
    confirmActive,
    prepareSendCheck,
    hideOpenOutgoing,
    shieldHint,
    modelOn,
    modelDown,
    collectAutoTokens,
    // Устаревшие имена — тонкие обёртки, пока ChatView не вычищен полностью.
    autoOn: computed(() => deps.isTokenSession()),
    setAutoOn: (_value: boolean) => undefined,
    scheduleCheck: () => undefined,
    fixOutgoing: hideOpenOutgoing,
    applyCandidate: async () => null as HideResult | null,
    hideWord: async () => null as HideResult | null,
    applyAllCandidates: async () => null as HideResult | null,
    undoHide: async () => false,
    ignoreForm: async (raw: string) => {
      const hash = await indexForm(raw);
      if (!hash) return;
      const sessionId = deps.activeSessionId();
      const next = new Set(ignoredHashes.value);
      next.add(hash);
      if (sessionId) await deps.saveIgnoredForms(sessionId, [...next]);
      hits.value = hits.value.map((hit) =>
        hit.value === raw ? { ...hit, status: "ignored" as const } : hit,
      );
    },
    restoreForm: async (raw: string) => {
      const hash = await indexForm(raw);
      if (!hash) return;
      const sessionId = deps.activeSessionId();
      const next = new Set(ignoredHashes.value);
      next.delete(hash);
      if (sessionId) await deps.saveIgnoredForms(sessionId, [...next]);
      hits.value = hits.value.map((hit) =>
        hit.value === raw && hit.status === "ignored"
          ? { ...hit, status: "open" as const }
          : hit,
      );
    },
  };
}
