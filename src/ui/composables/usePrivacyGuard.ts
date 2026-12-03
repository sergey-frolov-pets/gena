/**
 * Щит приватности в поле ввода (M3, M6, M7).
 *
 * Тумблер автопоиска включает подсказки: находки подсвечиваются синим, тап по
 * слову открывает облачко с именем токена. Панели над полем нет — решение
 * принимается точечно, по слову, и не отвлекает от набора. Перед отправкой
 * всё найденное скрывается само: открытый текст агенту не уходит.
 *
 * Найденные значения становятся токенами справочника `source: "auto"`,
 * поэтому «показать значения» и подсветка работают общим кодом справочника.
 * Работает только в защищённом режиме (решение Сергея 26.11.2026):
 * в обычном чате подсказка не появляется, текст уходит как есть.
 *
 * Зависимости чата приходят через `deps`: модуль не знает ни про стор,
 * ни про шаблон — это позволяет проверять его отдельно от ChatView.
 */
import { computed, nextTick, ref, watch, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import type { Finding } from "@/domain/privacy/detect";
import { isPrivacyModelReady, privacyModel } from "@/lib/privacy/model-settings";
import { scanPrivacy } from "@/lib/privacy/scan";
import { planAutoTokens, valueKey, wordOccurrences, type PlannedToken } from "@/domain/privacy/autotoken";
import {
  buildCandidates,
  candidateTokenType,
  findingsOfValue,
  planCandidateMask,
} from "@/domain/privacy/candidates";
import {
  formHash,
  keepDeclinedAway,
  readDeclinedSet,
  writeDeclinedSet,
} from "@/domain/privacy/declined";
import { gcAutoTokens } from "@/domain/privacy/gc";
import { entriesForSession, type TokenEntry } from "@/lib/tokens/registry";
import { listMessages } from "@/storage/db";
import { draftKey, readStoredText, writeStoredText } from "@/domain/turn/draft";

export interface PrivacyGuardDeps {
  t: TranslateFn;
  /** Черновик чата: щит правит его напрямую. */
  draft: Ref<string>;
  /** Защищённый режим включён для этого диалога. */
  isTokenSession: () => boolean;
  activeSessionId: () => string | null;
  tokenEntries: Ref<TokenEntry[]>;
  messages: Ref<{ content?: string }[]>;
  pendingSessionTokenIds: Ref<string[]>;
  autoGrow: () => void | Promise<void>;
  /** Записать авто-токены; `null` — справочник не записался, ошибку показал чат. */
  createAutoTokens: (items: readonly PlannedToken[]) => Promise<TokenEntry[] | null>;
  removeTokens: (ids: string[]) => Promise<void | number>;
  /** Ключ отказов по диалогу: хеши, не значения. */
  declinedKey: (sessionId: string | null) => string;
  historyText: () => string;
}

export interface HideResult {
  /** Черновик до и после: откат возможен, только пока текст равен `after`. */
  before: string;
  after: string;
  /** Записи справочника, созданные этим скрытием, — их уберёт откат. */
  created: TokenEntry[];
  /** Имя токена для подписи «Скрыто: …»; пусто — скрыто группой. */
  name: string;
}

export function usePrivacyGuard(deps: PrivacyGuardDeps) {
  const findings = ref<Finding[]>([]);
  /** Текст, на котором эти находки найдены: позиции подсветки верны только для него. */
  const foundText = ref("");
  /** Находки без учёта игнора форм: подсветка показывает и отвергнутое. */
  const highlightFindings = ref<Finding[]>([]);
  /** Тумблер автопоиска: кандидаты синим и облачко по тапу. */
  const autoOn = ref(false);
  /** Хеши форм, которые человек проигнорировал в облачке. */
  const ignoredForms = ref<Set<string>>(new Set());
  /** Форма → хеш: считается при скане, потому что хеш асинхронный. */
  const formHashes = ref<Map<string, string>>(new Map());
  /** Пересчёт кандидатов после того, как хеши форм досчитались. */
  const formsRevision = ref(0);
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** Ключи автопоиска — рядом с ключом отказов, на диалог. */
  function autoKeys(sessionId: string | null): { on: string; forms: string } {
    const base = deps.declinedKey(sessionId);
    return { on: `${base}:auto`, forms: `${base}:forms` };
  }

  /** Тумблер и игнор живут на диалог: в одном он нужен, в другом мешает. */
  function loadAutoState(): void {
    const keys = autoKeys(deps.activeSessionId());
    autoOn.value = readStoredText(window.localStorage, keys.on) === "1";
    ignoredForms.value = readDeclinedSet(window.localStorage, keys.forms);
    formHashes.value = new Map();
    formsRevision.value += 1;
  }

  watch(() => deps.activeSessionId(), () => loadAutoState(), { immediate: true });

  function setAutoOn(value: boolean): void {
    autoOn.value = value;
    writeStoredText(
      window.localStorage,
      autoKeys(deps.activeSessionId()).on,
      value ? "1" : "0",
    );
    if (value) scheduleCheck(deps.draft.value);
    else {
      highlightFindings.value = [];
      formsRevision.value += 1;
    }
  }

  /**
   * Досчитать хеши форм текущего скана.
   *
   * Игнор — про конкретное написание («8 999», а не «8999»), поэтому хеш
   * считается по сырому тексту и только для тех форм, что реально в черновике.
   */
  async function indexForms(findingsToIndex: readonly Finding[], text: string): Promise<void> {
    const next = new Map(formHashes.value);
    let added = false;
    for (const finding of findingsToIndex) {
      const raw = text.slice(finding.start, finding.end);
      if (!raw || next.has(raw)) continue;
      const hash = await formHash(raw);
      if (!hash) continue;
      next.set(raw, hash);
      added = true;
    }
    if (!added) return;
    formHashes.value = next;
    formsRevision.value += 1;
  }

  /** Эта форма уже отвергнута: подсветка остаётся, предложения — нет. */
  function isIgnored(raw: string): boolean {
    formsRevision.value;
    if (!raw) return false;
    const hash = formHashes.value.get(raw);
    return !!hash && ignoredForms.value.has(hash);
  }

  /** Модель поиска ПД настроена в «Подключениях» — щит выглядит иначе. */
  const modelOn = computed(() => isPrivacyModelReady(privacyModel.value));
  /** Модель настроена, но скан шёл локально: последняя попытка не удалась. */
  const modelDown = ref(false);
  const shieldHint = computed(() => {
    if (!modelOn.value) return deps.t("chat.tokenMode");
    return modelDown.value ? deps.t("chat.privacy.modelFallback") : deps.t("chat.privacy.modelOn");
  });

  /** Номер скана: ответ модели от устаревшего текста не должен перебивать свежий. */
  let scanSeq = 0;

  function scheduleCheck(text: string): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!text.trim() || !deps.isTokenSession()) {
        findings.value = [];
        foundText.value = "";
        return;
      }
      const seq = ++scanSeq;
      void scanPrivacy(text, { model: modelOn.value }).then(async (outcome) => {
        const declined = readDeclinedSet(
          window.localStorage,
          deps.declinedKey(deps.activeSessionId()),
        );
        const allowed = await keepDeclinedAway(outcome.findings, declined);
        // Текст успел измениться — результат устарел.
        if (seq !== scanSeq) return;
        await indexForms(outcome.findings, text);
        if (seq !== scanSeq) return;
        // Подсветка знает про все находки, облачко — только про неотвергнутые.
        highlightFindings.value = allowed;
        findings.value = allowed.filter(
          (finding) => !isIgnored(text.slice(finding.start, finding.end)),
        );
        foundText.value = text;
        modelDown.value = outcome.modelError === "network" || outcome.modelError === "bad_response";
      });
    }, 250);
  }

  watch(deps.draft, (value) => {
    scheduleCheck(value);
  });

  // Переключили защищённый режим — подсветка либо появляется сразу, либо исчезает.
  watch(
    () => deps.isTokenSession(),
    (on) => {
      resetCheck();
      if (on) scheduleCheck(deps.draft.value);
    },
  );

  function resetCheck(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    // Ответ скана, запущенного до сброса, больше не нужен.
    scanSeq += 1;
    findings.value = [];
    highlightFindings.value = [];
    foundText.value = "";
  }

  /**
   * Закрыть перед отправкой всё, что видит локальный детектор (M7).
   *
   * Скан идёт по самому тексту, а не по прошлым находкам: пока человек собирал
   * реплику, он мог вставить новое. Модель здесь не зовём — отправка не должна
   * ждать сеть. Не удалось записать справочник — отправку отменяем: открытый
   * текст агенту не уходит.
   */
  async function fixOutgoing(
    text: string,
    sessionId: string | null,
  ): Promise<{ text: string; ok: boolean }> {
    if (!text.trim()) return { text, ok: true };
    const outcome = await scanPrivacy(text, { model: false });
    if (!outcome.findings.length) return { text, ok: true };
    const declined = readDeclinedSet(
      window.localStorage,
      deps.declinedKey(sessionId ?? deps.activeSessionId()),
    );
    const allowed = await keepDeclinedAway(outcome.findings, declined);
    if (!allowed.length) return { text, ok: true };
    const plan = planAutoTokens(
      text,
      allowed,
      null,
      entriesForSession(sessionId),
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return { text, ok: true };
    if (plan.create.length) {
      const created = await deps.createAutoTokens(plan.create);
      if (!created) return { text, ok: false };
    }
    return { text: plan.text, ok: true };
  }

  /**
   * Убрать авто-записи диалога, которых больше нет ни в истории, ни в черновике
   * (M6). История читается из базы целиком: окно ленты обрезано, и по нему
   * старый токен выглядел бы сиротой, а его сообщения перестали бы раскрываться.
   */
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
      // Уборка не критична: следующая отправка попробует снова.
    }
  }

  /**
   * Кандидаты автоподсветки: имя, вхождения, игнор. Считаются только на том
   * тексте, который сканировали, — иначе облачко село бы на чужое слово.
   */
  const candidates = computed(() => {
    formsRevision.value;
    if (!autoOn.value || !deps.isTokenSession()) return [];
    const text = deps.draft.value;
    if (foundText.value !== text) return [];
    return buildCandidates(
      text,
      highlightFindings.value,
      entriesForSession(deps.activeSessionId()),
      deps.tokenEntries.value.map((entry) => entry.name),
      isIgnored,
    );
  });

  /** «Игнорировать» в облачке: это написание больше не предлагаем. */
  async function ignoreForm(raw: string): Promise<void> {
    const hash = await formHash(raw);
    if (!hash) return;
    const next = new Set(ignoredForms.value);
    next.add(hash);
    ignoredForms.value = next;
    writeDeclinedSet(window.localStorage, autoKeys(deps.activeSessionId()).forms, next);
    const text = foundText.value;
    findings.value = findings.value.filter(
      (finding) => text.slice(finding.start, finding.end) !== raw,
    );
    formsRevision.value += 1;
  }

  /** «Вернуть»: то же написание снова решает человек. */
  async function restoreForm(raw: string): Promise<void> {
    const hash = await formHash(raw);
    if (!hash || !ignoredForms.value.has(hash)) {
      formsRevision.value += 1;
      return;
    }
    const next = new Set(ignoredForms.value);
    next.delete(hash);
    ignoredForms.value = next;
    writeDeclinedSet(window.localStorage, autoKeys(deps.activeSessionId()).forms, next);
    formsRevision.value += 1;
  }

  /**
   * Скрыть значение из облачка: имя из подписи или своё, ко всем вхождениям.
   *
   * Маска ставится одним движением на всю группу: «1 200 ₽» и «1200 ₽» —
   * одно значение, разное написание. Возвращает снимок для отката: на мобиле
   * скрытие идёт одним тапом, и человеку нужна возможность передумать.
   */
  async function applyCandidate(
    finding: Finding,
    name: string | null,
  ): Promise<HideResult | null> {
    const text = deps.draft.value;
    if (foundText.value !== text) return null;
    return hideWithMask(finding, name, text);
  }

  /** Одна маска на группу значений — общая часть точечного скрытия. */
  async function hideWithMask(
    finding: Finding,
    name: string | null,
    text: string,
  ): Promise<HideResult | null> {
    const spans = findingsOfValue(text, highlightFindings.value, finding).map((item) => ({
      start: item.start,
      end: item.end,
      type: item.type,
    }));
    const suggested = candidates.value.find(
      (item) => item.key === valueKey(text.slice(finding.start, finding.end)),
    )?.name;
    const plan = planCandidateMask(
      text,
      spans,
      name ?? suggested ?? "",
      candidateTokenType(finding),
      entriesForSession(deps.activeSessionId()),
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return null;
    const created = await createAutoPlan(plan.create);
    // Справочник не записался — текст не трогаем, иначе значение пропадёт.
    if (!created) return null;
    applyHiddenText(plan.text);
    return {
      before: text,
      after: plan.text,
      created,
      name: name ?? suggested ?? "",
    };
  }

  /**
   * Скрыть обычное слово: тап по тексту, где ПД не нашлось.
   *
   * Тип записи — `generic`: справочник не должен выдавать такое слово за
   * найденную персону или сумму. Вхождения ищем по границам слова: находок
   * у него нет, а «кот» внутри «который» скрывать нельзя.
   */
  async function hideWord(
    span: { start: number; end: number },
    name: string,
  ): Promise<HideResult | null> {
    const text = deps.draft.value;
    if (foundText.value !== text) return null;
    const raw = text.slice(span.start, span.end);
    if (!raw.trim()) return null;
    const spans = wordOccurrences(text, raw);
    if (!spans.length) return null;
    const plan = planCandidateMask(
      text,
      spans,
      name,
      "generic",
      entriesForSession(deps.activeSessionId()),
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return null;
    const created = await createAutoPlan(plan.create);
    if (!created) return null;
    applyHiddenText(plan.text);
    return { before: text, after: plan.text, created, name: plan.name };
  }

  /** Записать авто-токены; `null` — не удалось, вызывающий отменяет скрытие. */  async function createAutoPlan(create: readonly PlannedToken[]): Promise<TokenEntry[] | null> {
    if (!create.length) return [];
    return deps.createAutoTokens(create);
  }

  /** Черновик получил замаскированный текст: пересканируем с чистого листа. */
  function applyHiddenText(text: string): void {
    deps.draft.value = text;
    // Позиции сдвинулись: старые находки больше не годятся — сканируем заново.
    findings.value = [];
    highlightFindings.value = [];
    void nextTick(() => {
      void deps.autoGrow();
      scheduleCheck(text);
    });
  }

  /**
   * Скрыть всё найденное разом: одна маска на весь черновик.
   *
   * Имена берутся предложенные (`planAutoTokens`), игнор формы уважается:
   * «8 999» можно не скрывать, даже если жмёшь «Скрыть все».
   */
  async function applyAllCandidates(): Promise<HideResult | null> {
    const text = deps.draft.value;
    if (foundText.value !== text) return null;
    const allowed = highlightFindings.value.filter(
      (finding) => !isIgnored(text.slice(finding.start, finding.end)),
    );
    if (!allowed.length) return null;
    const plan = planAutoTokens(
      text,
      allowed,
      null,
      entriesForSession(deps.activeSessionId()),
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return null;
    const created = await createAutoPlan(plan.create);
    if (!created) return null;
    applyHiddenText(plan.text);
    return { before: text, after: plan.text, created, name: "" };
  }

  /**
   * Передумал: вернуть черновик как было и убрать созданные записи.
   *
   * Откат — только пока черновик ровно тот, что оставило скрытие: иначе
   * человек уже продолжил печатать и вернуть старое значит потерять его текст.
   */
  async function undoHide(result: HideResult): Promise<boolean> {
    if (deps.draft.value !== result.after) return false;
    deps.draft.value = result.before;
    if (result.created.length) {
      await deps.removeTokens(result.created.map((entry) => entry.id));
    }
    findings.value = [];
    highlightFindings.value = [];
    void nextTick(() => {
      void deps.autoGrow();
      scheduleCheck(result.before);
    });
    return true;
  }

  return {
    findings,
    highlightFindings,
    foundText,
    autoOn,
    setAutoOn,
    candidates,
    isIgnored,
    applyCandidate,
    hideWord,
    applyAllCandidates,
    undoHide,
    ignoreForm,
    restoreForm,
    shieldHint,
    modelOn,
    modelDown,
    scheduleCheck,
    resetCheck,
    fixOutgoing,
    collectAutoTokens,
  };
}
