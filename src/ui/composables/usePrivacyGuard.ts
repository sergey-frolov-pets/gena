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
import { indexFormHash } from "@/domain/privacy/declined";
import {
  buildHitsFromFindings,
  collectExactSpans,
  liveSuggestedNames,
  mergeManualHit,
  nameSuggestions,
  nextOpenIndex,
  openCount,
  openHits,
  panelChips,
  prevOpenIndex,
  remapComposerHits,
  remapSuggestedByHit,
  replacementsFromSpans,
  setHitStatus,
  type FindingHit,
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
import { cleanSuggestName, soleTokenName, valueForUntokenize } from "@/domain/privacy/panel-name";
import { lookupForm } from "@/lib/tokens/forms";
import {
  buildPrivacyScanCorpus,
  withoutTokenLiteralHits,
} from "@/domain/privacy/scan-corpus";
import { loadNameBases, suggestBaseNames } from "@/domain/token/name-bases";
import {
  tokenInSession,
  type TokenEntry,
  type TokenInput,
} from "@/lib/tokens/registry";
import { withDeclensions } from "@/lib/tokens/morph/service";
import { rememberFormsForSpans, type FormStore } from "@/lib/tokens/forms";
import { listMessages } from "@/storage/db";
import { draftKey, readStoredText } from "@/domain/turn/draft";
import type { Session } from "@/domain/session";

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
    const { hash, next } = await indexFormHash(formHashes.value, raw);
    if (next) {
      formHashes.value = next;
      formsRevision.value += 1;
    }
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

  /**
   * Имена для пунктирного ряда «токены диалога».
   *
   * Раньше брали только `entriesForSession` — pending без sessionId, имена из
   * корпуса `⟦…⟧`, подсказки других хитов и уже занятые сумма1/почта1 из
   * справочника не попадали в ряд, хотя нумерация их уже учитывала.
   */
  const dialogTokenNames = computed(() => {
    const sessionId = deps.activeSessionId();
    const pending = new Set(deps.pendingSessionTokenIds.value);
    const seen = new Set<string>();
    const ranked: { name: string; createdAt: number; updatedAt: number }[] = [];
    const push = (raw: string | undefined, createdAt = 0, updatedAt = 0): void => {
      const name = String(raw ?? "").trim();
      if (!name) return;
      const key = name.toLocaleLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      ranked.push({ name, createdAt, updatedAt });
    };

    const visible = deps.tokenEntries.value
      .filter((entry) => tokenInSession(entry, sessionId) || pending.has(entry.id))
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt || b.updatedAt - a.updatedAt);
    for (const entry of visible) push(entry.name, entry.createdAt, entry.updatedAt);

    for (const text of [
      deps.draft.value,
      ...deps.messages.value.map((message) => message.content ?? ""),
    ]) {
      for (const token of parseTokens(text)) push(token.name);
    }

    // Только живые хиты: stale suggestedByHit после слёта черновика не тащим.
    const liveIds = new Set(hits.value.map((hit) => hit.id));
    for (const [id, name] of suggestedByHit.value) {
      if (id === activeHitId.value || !liveIds.has(id)) continue;
      push(name);
    }

    // Реальные записи справочника того же типа (сумма*, почта*) — для reuse.
    const stems = new Set<string>();
    for (const hit of hits.value) {
      if (hit.status !== "open" || !hit.type) continue;
      stems.add(MASK_LABEL[hit.type].toLocaleLowerCase());
    }
    if (stems.size > 0) {
      const occupied = deps.tokenEntries.value
        .slice()
        .sort((a, b) => b.createdAt - a.createdAt || b.updatedAt - a.updatedAt);
      for (const entry of occupied) {
        const trimmed = entry.name.trim();
        const match = /^(.*?)(\d+)$/u.exec(trimmed);
        const stem = (match ? match[1] : trimmed).toLocaleLowerCase();
        if (stems.has(stem)) push(entry.name, entry.createdAt, entry.updatedAt);
      }
    }

    return ranked
      .sort((a, b) => b.createdAt - a.createdAt || b.updatedAt - a.updatedAt)
      .map((item) => item.name);
  });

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
    // Без orphan-подсказок: иначе после слёта хитов почта1 остаётся в taken,
    // чипы предлагают почта2, а выбрать почта1 нельзя.
    return [
      ...deps.tokenEntries.value.map((entry) => entry.name),
      ...liveSuggestedNames(hits.value, suggestedByHit.value),
    ];
  }

  /**
   * Записи для reuse имени: сессия + pending + падежи из morph.
   *
   * Без pending свежий «имя1»/«Сергей» не виден до привязки сессии.
   * Без declensions «Сергея» не находит канон «Сергей» → плодится имя5.
   */
  function lookupEntries(): TokenEntry[] {
    const sessionId = deps.activeSessionId();
    const pending = new Set(deps.pendingSessionTokenIds.value);
    const visible = deps.tokenEntries.value.filter(
      (entry) => tokenInSession(entry, sessionId) || pending.has(entry.id),
    );
    return withDeclensions(visible);
  }

  /** Уже выданные имена по valueKey (из подсказок текущих хитов + справочник). */
  function assignedByValue(): Map<string, string> {
    const map = new Map<string, string>();
    for (const entry of lookupEntries()) {
      const key = valueKey(entry.value);
      if (key && !map.has(key)) map.set(key, entry.name);
      for (const form of entry.variants ?? []) {
        const formKey = valueKey(form);
        if (formKey && !map.has(formKey)) map.set(formKey, entry.name);
      }
    }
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
      lookupEntries(),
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
    const texts = buildPrivacyScanCorpus(draft, deps.messages.value);

    const nextHits: FindingHit[] = [];
    const nextSuggested = new Map<string, string>();
    let anyModelDown = false;
    // value→имя до пересборки: иначе sergey@ya.ru снова получит почта2,
    // а почта1 останется «занятым» stale-подсказкой и его нельзя выбрать.
    const assigned = assignedByValue();
    const taken = [...deps.tokenEntries.value.map((entry) => entry.name)];
    for (const name of assigned.values()) {
      if (!taken.includes(name)) taken.push(name);
    }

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
      const built = withoutTokenLiteralHits(
        buildHitsFromFindings(item.text, outcome.findings, {
          source: item.source,
          messageId: item.messageId,
          isIgnored,
          origin: "auto",
        }),
      );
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
    // Перемотка всегда держит панель заполненной: selectHit → applyPanelForHit.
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
    // То же значение → то же имя (имя1), не autoWordName/словоN.
    const assigned = assignedByValue();
    const suggest =
      normalizeTokenName(range.suggestedName ?? "") ||
      nameForValue(value, "person", lookupEntries(), takenNames(), assigned) ||
      autoWordName(takenNames());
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
    const entry = deps.tokenEntries.value.find(
      (item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    const form = lookupForm(deps.tokenForms, deps.draft.value, name, range.start);
    // Подпись — значение, не ⟦имя⟧ (в режиме «токены» displayValue часто скобки).
    panelValue.value = valueForUntokenize({
      form,
      visible: range.displayValue,
      entryValue: entry?.value,
      name,
    });
  }

  /**
   * Вернуть значение вместо `⟦имя⟧` в композере.
   *
   * Работает и без activeHit: после клика мимо id могли обнулить, а
   * `panelTokenized` + имя ещё держат кнопку «Отменить токенизацию».
   * Ищем токен по диапазону хита или по тексту — регистр имени в черновике
   * может отличаться от normalizeTokenName.
   */
  function untokenizeActive(): boolean {
    if (!panelTokenized.value && !activeHit.value) return false;
    const hit = activeHit.value?.source === "composer" ? activeHit.value : null;
    const name =
      (hit ? soleTokenName(hit.value) : null) || normalizeTokenName(panelName.value);
    if (!name) return false;
    const text = deps.draft.value;
    const key = name.toLocaleLowerCase();
    const entry = deps.tokenEntries.value.find(
      (item) => item.name.toLocaleLowerCase() === key,
    );

    let at = -1;
    let tokenLen = 0;
    if (hit && hit.end > hit.start) {
      const slice = text.slice(hit.start, hit.end);
      if (soleTokenName(slice)?.toLocaleLowerCase() === key) {
        at = hit.start;
        tokenLen = hit.end - hit.start;
      }
    }
    if (at < 0) {
      for (const parsed of parseTokens(text)) {
        if (parsed.name.toLocaleLowerCase() !== key) continue;
        at = parsed.start;
        tokenLen = parsed.end - parsed.start;
        break;
      }
    }
    if (at < 0 || tokenLen <= 0) return false;

    const form = lookupForm(deps.tokenForms, text, name, at);
    const restored = valueForUntokenize({
      form,
      visible: panelValue.value,
      entryValue: entry?.value,
      name,
    });
    applyHiddenText(text.slice(0, at) + restored + text.slice(at + tokenLen));
    if (hit?.id) hits.value = hits.value.filter((item) => item.id !== hit.id);
    else {
      hits.value = hits.value.filter(
        (item) =>
          !(
            item.source === "composer" &&
            item.status === "tokenized" &&
            soleTokenName(item.value)?.toLocaleLowerCase() === key
          ),
      );
    }
    activeHitId.value = null;
    panelTokenized.value = false;
    panelName.value = "";
    panelValue.value = "";
    foundText.value = deps.draft.value;
    return true;
  }

  /**
   * Записи удалили из «Соответствий»: убрать токенизированные хиты этих имён
   * и сбросить панель, если она держала одно из них.
   */
  function forgetRemovedNames(names: readonly string[]): void {
    const keys = new Set(names.map((name) => tokenNameKey(name)).filter(Boolean));
    if (keys.size === 0) return;
    hits.value = hits.value.filter((item) => {
      if (item.status !== "tokenized") return true;
      const name = soleTokenName(item.value);
      if (!name) return true;
      return !keys.has(tokenNameKey(name));
    });
    if (panelTokenized.value && keys.has(tokenNameKey(panelName.value))) {
      activeHitId.value = null;
      panelTokenized.value = false;
      panelName.value = "";
      panelValue.value = "";
    }
    foundText.value = deps.draft.value;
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
    if (first) selectHit(first.id);
    else selectHit(hit.id);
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
    selectHit(hit.id);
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
  /** Сколько точных вхождений активного значения в черновике. */
  const activeMatchCount = computed(() => {
    const hit = activeHit.value;
    if (!hit || hit.source !== "composer") return 0;
    if (foundText.value !== deps.draft.value) return 0;
    const value = hit.value.trim();
    if (!value) return 0;
    return collectExactSpans(deps.draft.value, value, hit.type ?? "person").length;
  });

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
    // «Все» — по точному тексту в черновике. Раньше findingsOfValue звали
    // со списком из одного хита, поэтому второе «$0.5m» не скрывалось.
    const openFindings = hits.value
      .filter((item) => item.source === "composer" && item.status === "open")
      .map((item) => ({
        start: item.start,
        end: item.end,
        type: item.type ?? ("person" as const),
        value: item.value,
        confidence: 1,
      }));
    const fromHits =
      scope === "one"
        ? [{ start: hit.start, end: hit.end, type: finding.type }]
        : findingsOfValue(text, openFindings, finding).map((item) => ({
            start: item.start,
            end: item.end,
            type: item.type,
          }));
    const exact =
      scope === "one" ? [] : collectExactSpans(text, hit.value, finding.type);
    const merged = new Map<string, { start: number; end: number; type: Finding["type"] }>();
    for (const span of [...fromHits, ...exact]) {
      if (!(span.end > span.start)) continue;
      merged.set(`${span.start}:${span.end}`, {
        start: span.start,
        end: span.end,
        type: span.type ?? finding.type,
      });
    }
    const effectiveSpans =
      merged.size > 0
        ? [...merged.values()].sort((a, b) => a.start - b.start)
        : [{ start: hit.start, end: hit.end, type: finding.type }];

    const sessionEntries = lookupEntries();
    // Имя из чипа могло быть в полном справочнике, но не в узкой сессии —
    // подмешиваем запись с этим именем, чтобы byName/variants сработали.
    const byChosenName = deps.tokenEntries.value.filter(
      (entry) => tokenNameKey(entry.name) === tokenNameKey(trimmed),
    );
    const maskEntries = withDeclensions(
      [...sessionEntries, ...byChosenName.filter((entry) => !sessionEntries.some((s) => s.id === entry.id))],
    );
    const plan = planCandidateMask(
      text,
      effectiveSpans,
      trimmed,
      candidateTokenType(finding),
      maskEntries,
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return null;

    const existing =
      maskEntries.find((entry) => tokenNameKey(entry.name) === tokenNameKey(plan.name)) ??
      deps.tokenEntries.value.find((entry) => tokenNameKey(entry.name) === tokenNameKey(plan.name));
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

  /**
   * Перед отправкой: тот же полный PII-скан, что и щит (корпус + модель).
   *
   * runCheck сохраняет value→имя (почта1 для sergey@ya.ru) и не оставляет
   * stale-подсказки, из‑за которых имя нельзя было выбрать снова.
   */
  async function prepareSendCheck(): Promise<number> {
    if (!deps.isTokenSession()) return 0;
    await runCheck();
    return openHitCount.value;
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
      lookupEntries(),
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

  // Черновик уехал от скана — координаты лгут: сбрасываем хиты и их
  // подсказки имён. Иначе почта1 залипает в taken как stale.
  watch(deps.draft, (value) => {
    if (!foundText.value || foundText.value === value) return;
    hits.value = [];
    foundText.value = "";
    activeHitId.value = null;
    panelName.value = "";
    panelValue.value = "";
    panelTokenized.value = false;
    suggestedByHit.value = new Map();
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
    forgetRemovedNames,
    ignoreActive,
    restoreActive,
    confirmActive,
    activeMatchCount,
    prepareSendCheck,
    hideOpenOutgoing,
    shieldHint,
    modelOn,
    modelDown,
    collectAutoTokens,
  };
}
