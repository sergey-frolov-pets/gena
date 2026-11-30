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
import { planAutoTokens, type PlannedToken } from "@/domain/privacy/autotoken";
import { restoreTokenValue, tokenUsedInHistory } from "@/domain/privacy/panel";
import { keepDeclinedAway, readDeclinedSet, valueHash, writeDeclinedSet } from "@/domain/privacy/declined";
import { gcAutoTokens } from "@/domain/privacy/gc";
import { entriesForSession, type TokenEntry } from "@/lib/tokens/registry";
import { listMessages } from "@/storage/db";
import { draftKey, readStoredText } from "@/domain/turn/draft";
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
  const masked = ref(0);
  const undoText = ref<string | null>(null);
  /** Записи, созданные последним автоскрытием: откат снимает их одним пакетом. */
  const autoIds = ref<string[]>([]);
  const dismissed = ref<string | null>(null);
  /** Панель открыта, пока не нажали ×: «Скрыть» и «Вернуть текст» её не сворачивают. */
  const panelOpen = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let masking = false;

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
        findings.value = allowed;
        foundText.value = text;
        // Нашли что скрыть — панель открывается и дальше держится сама.
        if (allowed.length) panelOpen.value = true;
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
    foundText.value = "";
    masked.value = 0;
    undoText.value = null;
    autoIds.value = [];
    panelOpen.value = false;
  }

  return {
    findings,
    foundText,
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
