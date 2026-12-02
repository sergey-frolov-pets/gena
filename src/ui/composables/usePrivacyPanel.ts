/**
 * Панель проверки перед отправкой (M3, M6, M7).
 *
 * Не запрещает отправку, а предлагает: найденные значения становятся
 * токенами справочника `source: "auto"`, поэтому «показать значения»,
 * подсветка и «вернуть текст» работают общим кодом справочника.
 * Работает только в защищённом режиме (решение Сергея 26.11.2026):
 * в обычном чате подсказка не появляется, текст уходит как есть.
 *
 * Зависимости чата приходят через `deps`: модуль не знает ни про стор,
 * ни про шаблон — это позволяет проверять его отдельно от ChatView.
 */
import { computed, nextTick, ref, watch, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import type { Finding, FindingType } from "@/domain/privacy/detect";
import { isPrivacyModelReady, privacyModel } from "@/lib/privacy/model-settings";
import { scanPrivacy } from "@/lib/privacy/scan";
import { planAutoTokens, valueKey, type PlannedToken } from "@/domain/privacy/autotoken";
import {
  buildCandidates,
  candidateTokenType,
  findingsOfValue,
  planCandidateMask,
} from "@/domain/privacy/candidates";
import { restoreTokenValue, tokenUsedInHistory } from "@/domain/privacy/panel";
import {
  formHash,
  keepDeclinedAway,
  readDeclinedSet,
  valueHash,
  writeDeclinedSet,
} from "@/domain/privacy/declined";
import { gcAutoTokens } from "@/domain/privacy/gc";
import { entriesForSession, type TokenEntry } from "@/lib/tokens/registry";
import { listMessages } from "@/storage/db";
import { draftKey, readStoredText, writeStoredText } from "@/domain/turn/draft";
import { formatToken, parseTokens, tokenNameKey } from "@/domain/token/format";

export interface PrivacyPanelDeps {
  t: TranslateFn;
  /** Черновик чата: панель правит его напрямую. */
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

export function usePrivacyPanel(deps: PrivacyPanelDeps) {
  const findings = ref<Finding[]>([]);
  /** Включённые чипы типов с панели: null — панель не открывалась, закрываем всё. */
  const sendTypes = ref<Set<FindingType> | null>(null);
  /** Текст, на котором эти находки найдены: позиции подсветки верны только для него. */
  const foundText = ref("");
  /** Находки без учёта игнора форм: подсветка показывает и отвергнутое. */
  const highlightFindings = ref<Finding[]>([]);
  /** Тумблер автоподсветки: кандидаты синим и подписи с именами токенов. */
  const autoOn = ref(false);
  /** Хеши форм, которые человек проигнорировал в облачке. */
  const ignoredForms = ref<Set<string>>(new Set());
  /** Форма → хеш: считается при скане, потому что хеш асинхронный. */
  const formHashes = ref<Map<string, string>>(new Map());
  /** Пересчёт кандидатов после того, как хеши форм досчитались. */
  const formsRevision = ref(0);
  const masked = ref(0);
  const undoText = ref<string | null>(null);
  /** Записи, созданные последним автоскрытием: откат снимает их одним пакетом. */
  const autoIds = ref<string[]>([]);
  const dismissed = ref<string | null>(null);
  /** Панель открыта, пока не нажали ×: «Скрыть» и «Вернуть текст» её не сворачивают. */
  const panelOpen = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let masking = false;

  /** Ключи автоподсветки — рядом с ключом отказов, на диалог. */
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
      if (!text.trim() || !deps.isTokenSession() || dismissed.value === text) {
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
        // Подсветка знает про все находки, панель — только про неотвергнутые.
        highlightFindings.value = allowed;
        findings.value = allowed.filter(
          (finding) => !isIgnored(text.slice(finding.start, finding.end)),
        );
        foundText.value = text;
        // Нашли что скрыть — панель открывается сама, если автоподсветка выключена.
        if (allowed.length && !autoOn.value) panelOpen.value = true;
        modelDown.value = outcome.modelError === "network" || outcome.modelError === "bad_response";
      });
    }, 250);
  }

  watch(deps.draft, (value) => {
    // Наше собственное маскирование не должно стирать «Скрыто: N».
    if (masking) {
      scheduleCheck(value);
      return;
    }
    masked.value = 0;
    undoText.value = null;
    autoIds.value = [];
    scheduleCheck(value);
  });

  // Переключили защищённый режим — панель либо появляется сразу, либо исчезает.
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
    masked.value = 0;
    undoText.value = null;
    autoIds.value = [];
    dismissed.value = null;
    panelOpen.value = false;
  }

  /** Скрыть найденное: находки становятся настоящими токенами справочника. */
  async function onMask(types: FindingType[]): Promise<void> {
    await applyMask(findings.value, new Set(types));
  }

  /** Скрыть одну находку из списка панели. */
  async function onHide(finding: Finding): Promise<void> {
    await applyMask([finding], new Set([finding.type]));
  }

  /** «Не скрывать»: значение больше не предлагаем в этом диалоге (храним хеш). */
  async function onDecline(finding: Finding): Promise<void> {
    findings.value = findings.value.filter((item) => item !== finding);
    const hash = await valueHash(finding.value);
    if (!hash) return;
    const key = deps.declinedKey(deps.activeSessionId());
    const declined = readDeclinedSet(window.localStorage, key);
    if (declined.has(hash)) return;
    declined.add(hash);
    writeDeclinedSet(window.localStorage, key, declined);
  }

  /**
   * Записи, созданные детектором в этом диалоге: панель показывает их
   * с «Вернуть текст», поэтому значение остаётся в памяти справочника.
   */
  const autoTokens = computed(() =>
    entriesForSession(deps.activeSessionId()).filter((entry) => entry.source === "auto"),
  );

  /**
   * Панель открыта, пока не нажали «×», и в ней есть что показать: находки,
   * итог последнего скрытия или авто-токены с «Вернуть текст». Действия внутри
   * панели её не закрывают — иначе после первого «Скрыть» пропадали бы
   * остальные варианты.
   */
  const panelVisible = computed(
    () =>
      deps.isTokenSession() &&
      panelOpen.value &&
      (findings.value.length > 0 || masked.value > 0 || autoTokens.value.length > 0),
  );

  /**
   * Вернуть значение авто-токена в черновик. Запись удаляется только если
   * токена нет в отправленной истории — иначе прошлые сообщения перестанут
   * раскрываться.
   */
  async function onReturnToken(id: string): Promise<void> {
    const entry = deps.tokenEntries.value.find((item) => item.id === id);
    if (!entry) return;
    panelOpen.value = true;
    const result = restoreTokenValue(deps.draft.value, entry.name, entry.value);
    if (result.hits) {
      masking = true;
      deps.draft.value = result.text;
      // Если в черновике больше нет авто-токенов, статус «Скрыто: N» больше не врёт.
      const names = new Set(autoTokens.value.map((item) => tokenNameKey(item.name)));
      const stillHidden = parseTokens(deps.draft.value).some((token) => names.has(tokenNameKey(token.name)));
      if (!stillHidden) masked.value = 0;
      void nextTick(() => {
        masking = false;
        void deps.autoGrow();
        scheduleCheck(deps.draft.value);
      });
    }
    if (tokenUsedInHistory(deps.historyText(), entry.name)) return;
    try {
      await deps.removeTokens([entry.id]);
      deps.pendingSessionTokenIds.value = deps.pendingSessionTokenIds.value.filter(
        (item) => item !== entry.id,
      );
    } catch {
      // Справочник не почистился — запись останется неиспользованной.
    }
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
    types: ReadonlySet<FindingType> | null,
  ): Promise<{ text: string; ok: boolean }> {
    if (!text.trim()) return { text, ok: true };
    const outcome = await scanPrivacy(text, { model: false });
    if (!outcome.findings.length) return { text, ok: true };
    const declined = readDeclinedSet(window.localStorage, deps.declinedKey(sessionId ?? deps.activeSessionId()));
    const allowed = await keepDeclinedAway(outcome.findings, declined);
    if (!allowed.length) return { text, ok: true };
    const plan = planAutoTokens(
      text,
      allowed,
      types,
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

  /** Общая часть «скрыть»: панель целиком или одна находка. */
  async function applyMask(findingsToHide: readonly Finding[], types: ReadonlySet<FindingType>): Promise<void> {
    const sessionId = deps.activeSessionId();
    const plan = planAutoTokens(
      deps.draft.value,
      findingsToHide,
      types,
      entriesForSession(sessionId),
      deps.tokenEntries.value.map((entry) => entry.name),
    );
    if (!plan.hidden) return;
    panelOpen.value = true;

    const before = deps.draft.value;
    let created: TokenEntry[] = [];
    if (plan.create.length) {
      const saved = await deps.createAutoTokens(plan.create);
      // Справочник не записался — текст не трогаем, иначе значение пропадёт.
      if (!saved) return;
      created = saved;
    }

    undoText.value = before;
    autoIds.value = created.map((entry) => entry.id);
    masking = true;
    deps.draft.value = plan.text;
    // Позиции после замены сдвинулись, поэтому старый список не годится — но и
    // закрывать панель нельзя: человек скрыл одно, а остальные находки должны
    // остаться на месте. Чистим и сразу пересканируем новый текст.
    findings.value = [];
    masked.value = plan.hidden;
    void nextTick(() => {
      masking = false;
      void deps.autoGrow();
      scheduleCheck(plan.text);
    });
  }

  async function onUndo(): Promise<void> {
    const previous = undoText.value;
    if (previous === null) return;
    panelOpen.value = true;
    const created = autoIds.value;
    autoIds.value = [];
    masking = true;
    deps.draft.value = previous;
    undoText.value = null;
    masked.value = 0;
    void nextTick(() => {
      masking = false;
      void deps.autoGrow();
      scheduleCheck(previous);
    });
    if (!created.length) return;
    // Что уже ушло в историю, не удаляем: иначе отправленное сообщение
    // перестанет раскрываться. В черновике этих токенов после отката нет.
    const history = deps.historyText();
    const orphans = created.filter((id) => {
      const entry = deps.tokenEntries.value.find((item) => item.id === id);
      return entry ? !history.includes(formatToken(entry.name)) : false;
    });
    if (!orphans.length) return;
    try {
      await deps.removeTokens(orphans);
      const pending = new Set(orphans);
      deps.pendingSessionTokenIds.value = deps.pendingSessionTokenIds.value.filter(
        (id) => !pending.has(id),
      );
    } catch {
      // Справочник не почистился — токены просто останутся неиспользованными.
    }
  }

  /**
   * Кандидаты автоподсветки: имя, вхождения, игнор. Считаются только на том
   * тексте, который сканировали, — иначе подписи сели бы на чужие слова.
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
   * одно значение, разное написание.
   */
  async function applyCandidate(finding: Finding, name: string | null): Promise<void> {
    const text = deps.draft.value;
    if (foundText.value !== text) return;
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
    if (!plan.hidden) return;
    let created: TokenEntry[] = [];
    if (plan.create.length) {
      const saved = await deps.createAutoTokens(plan.create);
      // Справочник не записался — текст не трогаем, иначе значение пропадёт.
      if (!saved) return;
      created = saved;
    }
    panelOpen.value = true;
    undoText.value = text;
    autoIds.value = created.map((entry) => entry.id);
    masking = true;
    deps.draft.value = plan.text;
    masked.value = plan.hidden;
    // Позиции сдвинулись: старые находки больше не годятся — сканируем заново.
    findings.value = [];
    highlightFindings.value = [];
    void nextTick(() => {
      masking = false;
      void deps.autoGrow();
      scheduleCheck(plan.text);
    });
  }

  function onTypes(types: FindingType[] | null): void {
    sendTypes.value = types ? new Set(types) : null;
  }

  function onDismiss(): void {
    dismissed.value = deps.draft.value;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    // Скан, запущенный до «×», не должен открыть панель заново.
    scanSeq += 1;
    findings.value = [];
    highlightFindings.value = [];
    foundText.value = "";
    masked.value = 0;
    undoText.value = null;
    autoIds.value = [];
    panelOpen.value = false;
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
    ignoreForm,
    restoreForm,
    sendTypes,
    masked,
    undoText,
    autoTokens,
    panelVisible,
    shieldHint,
    modelOn,
    modelDown,
    scheduleCheck,
    resetCheck,
    fixOutgoing,
    collectAutoTokens,
    onMask,
    onHide,
    onDecline,
    onReturnToken,
    onUndo,
    onTypes,
    onDismiss,
  };
}
