<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import {
  agents,
  loadAgents,
  createAgent,
  removeAgent,
  updateAgentKey,
  updateAgent,
  getAgentKey,
} from "@/lib/app/store";
import { checkConnection } from "@/lib/agent/connection-check";
import { validateAgentDraft, type AgentFormError } from "@/lib/agent/agent-form";
import { describeError } from "@/lib/app/errors";
import { useLocale } from "@/i18n";
import {
  MAX_QUICK_REPLIES,
  normalizeQuickReplies,
  type Agent,
  type AgentConfig,
  type Protocol,
} from "@/storage/types";
import ConfirmModal from "@/components/ConfirmModal.vue";
import AccessModal from "@/components/AccessModal.vue";
import { deleteServer, listAgents, listServers, putAgent, putServer } from "@/storage/db";
import { mergeAgents } from "@/storage/backup";
import {
  agentsFileFrom,
  parseAgentsFile,
  serializeAgentsJson,
  serializeAgentsYaml,
} from "@/lib/agent/agent-settings-file";
import {
  fetchAccount,
  fetchModelIds,
  fetchModelPrices,
  readSnapshots,
  writeModelPrices,
  writeSnapshot,
  type AccountSnapshot,
} from "@/domain/provider-account";
import { connectableProviders, providerByBaseUrl } from "@/domain/providers";
import { protocolForm } from "@/domain/protocol";
import { resolvePrivacyMode } from "@/domain/privacy/mode";
import {
  isPrivacyModelReady,
  privacyModel,
  savePrivacyModel,
} from "@/lib/privacy/model-settings";
import { confirmPlainSend, setConfirmPlainSend } from "@/lib/privacy/confirm-plain-send";
import { scanWithModel } from "@/lib/privacy/model-scan";
import type { PrivacyMode } from "@/storage/types";

import { checkGenaServer, normalizeServerUrl } from "@/lib/server/gena-server";
import { openAgentKey, sealAgentKey } from "@/crypto/agent-key-cipher";
import {
  mergeServers,
  parseServersFile,
  serializeServersJson,
  serializeServersYaml,
  serversFileFrom,
} from "@/lib/server/server-settings-file";
import { newId } from "@/shared/id";
import { notifyAnswer, type PermissionState } from "@/lib/ui/notifications";
import { useCommandButtons } from "@/lib/command-buttons";
import {
  fetchPushStatus,
  pushState,
  sendTestPush,
  subscribePush,
  unsubscribePush,
  type PushState,
  type PushStatus,
} from "@/lib/io/push";
import { openToken } from "@/lib/server/gena-server";
import { useNotificationsState } from "@/ui/composables/useNotificationsState";
import type { GenaServer } from "@/storage/types";

const { t } = useLocale();

// --- Кнопки команд ---
// Словарь и persist — в `@/lib/command-buttons`; здесь переключатель и фразы.
const { settings: commandButtonSettings } = useCommandButtons();

// --- Уведомления ---
// Политика показа — в `@/lib/notifications`; здесь переключатели и кнопки.
const {
  settings: noticeSettings,
  permission: noticePermission,
  patch: patchNoticeSettings,
  ask: askNoticePermission,
  refreshPermission: refreshNoticePermission,
} = useNotificationsState();

const noticeAnswer = computed({
  get: () => noticeSettings.value.answer,
  set: (value: boolean) => patchNoticeSettings({ answer: value }),
});

const noticeOnlyHidden = computed({
  get: () => noticeSettings.value.onlyHidden,
  set: (value: boolean) => patchNoticeSettings({ onlyHidden: value }),
});

const NOTICE_STATE_KEYS = {
  granted: "connections.notify.state.granted",
  denied: "connections.notify.state.denied",
  default: "connections.notify.state.default",
  unsupported: "connections.notify.state.unsupported",
} as const satisfies Record<PermissionState, string>;

const noticePermissionText = computed(() =>
  t("connections.notify.permission", {
    state: t(NOTICE_STATE_KEYS[noticePermission.value]),
  }),
);

/** Итог кнопки «Проверить»: пусто, пока не нажимали. */
const noticeTestResult = ref<"" | "sent" | "failed">("");

async function allowNotifications(): Promise<void> {
  noticeTestResult.value = "";
  await askNoticePermission();
}

/** Проверочный тост: настройки игнорируем, показываем принудительно. */
function testNotification(): void {
  const sent = notifyAnswer(
    { sessionId: `notice-test-${Date.now()}`, text: t("connections.notify.test") },
    {
      settings: { ...noticeSettings.value, answer: true, onlyHidden: false },
      permission: noticePermission.value,
      hidden: true,
    },
  );
  noticeTestResult.value = sent ? "sent" : "failed";
}

onMounted(() => {
  refreshNoticePermission();
});

// --- Push (этап B): подписка на сервере Gena ---
// Состояние подписки знает браузер, кто получатель — сервер. Ошибки показываем текстом.
const pushServerId = ref<string>("");
const pushStatus = ref<PushState | "">("");
const pushBusy = ref(false);
const pushMessage = ref("");
const pushFailed = ref(false);
// Статус с сервера: сколько устройств подписано и подписано ли текущее.
const pushServerStatus = ref<PushStatus | null>(null);

const pushServer = computed(
  () => servers.value.find((item) => item.id === pushServerId.value) ?? servers.value[0] ?? null,
);

const noticePushMessages = computed({
  get: () => noticeSettings.value.pushMessages,
  set: (value: boolean) => patchNoticeSettings({ pushMessages: value }),
});

const noticePushAccess = computed({
  get: () => noticeSettings.value.pushAccess,
  set: (value: boolean) => patchNoticeSettings({ pushAccess: value }),
});

const pushStatusText = computed(() => {
  if (!servers.value.length) return t("connections.notify.push.noServer");
  if (pushStatus.value === "unsupported") return t("connections.notify.push.unsupported");
  if (pushStatus.value === "denied") return t("connections.notify.push.denied");
  const devices = pushServerStatus.value?.count ?? 0;
  if (pushStatus.value === "on") {
    return devices > 1
      ? t("connections.notify.push.connected") + " · " + String(devices)
      : t("connections.notify.push.connected");
  }
  return t("connections.notify.push.disconnected");
});

async function refreshPushStatus(): Promise<void> {
  try {
    pushStatus.value = await pushState();
  } catch {
    pushStatus.value = "off";
  }
  const server = pushServer.value;
  if (!server) {
    pushServerStatus.value = null;
    return;
  }
  try {
    pushServerStatus.value = await fetchPushStatus({
      url: server.url,
      token: await openToken(server),
    });
  } catch {
    // Сервер старее 1.2.0 или недоступен — показываем только состояние браузера.
    pushServerStatus.value = null;
  }
}

async function testPush(): Promise<void> {
  const server = pushServer.value;
  if (!server || pushBusy.value) return;
  pushBusy.value = true;
  pushMessage.value = "";
  pushFailed.value = false;
  try {
    const sent = await sendTestPush({ url: server.url, token: await openToken(server) });
    pushFailed.value = sent === 0;
    pushMessage.value =
      sent > 0 ? t("connections.notify.push.testSent") : t("connections.notify.push.testFailed");
  } catch (e) {
    pushFailed.value = true;
    pushMessage.value = describeError(e);
  } finally {
    pushBusy.value = false;
  }
}

async function connectPush(): Promise<void> {
  const server = pushServer.value;
  if (!server || pushBusy.value) return;
  pushBusy.value = true;
  pushMessage.value = "";
  pushFailed.value = false;
  try {
    await subscribePush({ url: server.url, token: await openToken(server) });
    pushMessage.value = t("connections.notify.push.connected");
  } catch (e) {
    pushFailed.value = true;
    pushMessage.value = describeError(e);
  } finally {
    pushBusy.value = false;
    await refreshPushStatus();
  }
}

async function disconnectPush(): Promise<void> {
  const server = pushServer.value;
  if (!server || pushBusy.value) return;
  pushBusy.value = true;
  pushMessage.value = "";
  pushFailed.value = false;
  try {
    await unsubscribePush({ url: server.url, token: await openToken(server) });
    pushMessage.value = t("connections.notify.push.disconnected");
  } catch (e) {
    pushFailed.value = true;
    pushMessage.value = describeError(e);
  } finally {
    pushBusy.value = false;
    await refreshPushStatus();
  }
}

onMounted(() => {
  void refreshPushStatus();
});

const name = ref("");
const address = ref("");
const apiKey = ref("");
const contextSize = ref(20);
const callLimit = ref(0);
const llmModel = ref("");
/** Стандартные сообщения: textarea, одна строка — одна кнопка. */
const quickRepliesText = ref("");
/** Режим приватности подключения: trusted / tokens / auto. */
const privacy = ref<PrivacyMode>("trusted");

// --- Поиск персональных данных моделью (отдельное подключение) ---
// Пока адрес и модель не заданы, щит в чате работает локально и выглядит
// как раньше. Включённая настройка меняет вид щита (бейдж S) и добавляет
// второй слой поиска поверх локального детектора.
const privacyModelForm = ref({
  enabled: privacyModel.value.enabled,
  address: privacyModel.value.address,
  model: privacyModel.value.model,
});
// Ключ — отдельно от формы: пустое поле означает «не трогать сохранённый»,
// а `key: ""` в savePrivacyModel — «стереть». В форме их не различить,
// и «Проверить» после сохранения стирало только что введённый ключ.
const privacyModelKeyInput = ref("");
const privacyModelReady = computed(() => isPrivacyModelReady(privacyModel.value));
const privacyModelHasKey = computed(() => privacyModel.value.sealedKey !== "");
const privacyModelStatus = ref<"" | "checking" | "ok" | "error">("");
const privacyModelStatusText = ref("");
const privacyModelSaved = ref(false);

function onConfirmPlainSendChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  setConfirmPlainSend(input.checked);
}

async function savePrivacyModelSettings(): Promise<void> {
  const typedKey = privacyModelKeyInput.value.trim();
  await savePrivacyModel({
    enabled: privacyModelForm.value.enabled,
    address: privacyModelForm.value.address,
    model: privacyModelForm.value.model,
    key: typedKey === "" ? undefined : typedKey,
  });
  privacyModelKeyInput.value = "";
  privacyModelSaved.value = true;
  setTimeout(() => {
    privacyModelSaved.value = false;
  }, 1500);
}

async function testPrivacyModel(): Promise<void> {
  // Проверяем ровно то, что лежит в настройке: сначала сохраняем введённое,
  // иначе новый ключ останется только в форме и запрос уйдёт без него.
  await savePrivacyModelSettings();
  privacyModelStatus.value = "checking";
  privacyModelStatusText.value = "";
  const sample = "Иванов Иван, +7 999 123-45-67, 1 000 ₽";
  const result = await scanWithModel(sample);
  if (result.ok) {
    privacyModelStatus.value = "ok";
    privacyModelStatusText.value = t("connections.privacy.checkOk", {
      count: result.findings.length,
    });
    return;
  }
  privacyModelStatus.value = "error";
  privacyModelStatusText.value = t("connections.privacy.checkFail", { reason: result.message });
}
/** Агент, у которого берём готовый набор стандартных сообщений. */
const importFromId = ref("");
const protocol = ref<Protocol>("http_json");
/** Поля формы по протоколу — таблица в `domain/protocol.ts`. */
const form = computed(() => protocolForm(protocol.value));
const model = ref("");
const systemPrompt = ref("");
const preferFree = ref(false);
const poolModels = ref<{ id: string; free: boolean; dailyLimit: number }[]>([]);
const mixRoutes = ref<{ agentId: string; model: string }[]>([]);
const error = ref("");
const notice = ref("");
const listedModels = ref<string[]>([]);
const modelsBusy = ref(false);
const agentsFileInput = ref<HTMLInputElement | null>(null);

onMounted(() => {
  accounts.value = readSnapshots();
  void loadServers();
});

/** Агент, у которого подтверждаем удаление. */
const confirmRemoveId = ref("");
const confirmRemoveAgent = computed(() =>
  agents.value.find((agent) => agent.id === confirmRemoveId.value),
);

const accounts = ref<Record<string, AccountSnapshot>>({});
const servers = ref<GenaServer[]>([]);
const serverName = ref("");
const serverUrl = ref("");
const serverToken = ref("");
const serverBusy = ref(false);
const serverCheck = ref<{ state: "idle" | "checking" | "ok" | "fail"; msg?: string }>({ state: "idle" });
const confirmRemoveServerId = ref("");
/** Сервер, у которого открыт список доступов; null — окно закрыто. */
const accessServerId = ref("");
const accessServer = computed(
  () => servers.value.find((item) => item.id === accessServerId.value) ?? null,
);
const confirmRemoveServer = computed(() =>
  servers.value.find((item) => item.id === confirmRemoveServerId.value),
);

/** Состояние проверки связи по serverId — как testStates у агентов. */
const serverStates = ref<Record<string, { state: "checking" | "ok" | "fail"; msg?: string }>>({});
/** id редактируемого сервера (null — режим создания). */
const editingServerId = ref<string | null>(null);
const serversFileInput = ref<HTMLInputElement | null>(null);

const serverFormTitle = computed(() =>
  editingServerId.value ? t("connections.servers.editTitle") : t("connections.servers.add"),
);

const serverSaveLabel = computed(() =>
  editingServerId.value ? t("connections.servers.saveChanges") : t("connections.servers.save"),
);

async function loadServers(): Promise<void> {
  servers.value = await listServers();
}

async function checkServer(): Promise<void> {
  if (!serverUrl.value.trim()) return;
  serverCheck.value = { state: "checking" };
  try {
    const info = await checkGenaServer(serverUrl.value, serverToken.value.trim());
    serverCheck.value = {
      state: "ok",
      msg: t("connections.servers.ok", {
        name: info.name,
        version: info.version || "—",
        sessions: info.sessions,
      }),
    };
  } catch (e) {
    serverCheck.value = {
      state: "fail",
      msg: t("connections.servers.fail", {
        error: e instanceof Error ? e.message : String(e),
      }),
    };
  }
}

function resetServerForm(): void {
  serverName.value = "";
  serverUrl.value = "";
  serverToken.value = "";
  serverCheck.value = { state: "idle" };
  editingServerId.value = null;
}

/** Правка сервера: токен не показываем — пустое поле оставит прежний. */
function startEditServer(server: GenaServer): void {
  editingServerId.value = server.id;
  serverName.value = server.name;
  serverUrl.value = server.url;
  serverToken.value = "";
  serverCheck.value = { state: "idle" };
  error.value = "";
  notice.value = "";
}

async function saveServer(): Promise<void> {
  const url = normalizeServerUrl(serverUrl.value);
  const token = serverToken.value.trim();
  const editing =
    editingServerId.value === null
      ? undefined
      : servers.value.find((item) => item.id === editingServerId.value);
  // Новому серверу токен обязателен; при правке пустое поле оставляет прежний.
  if (!url || (!token && !editing)) return;
  serverBusy.value = true;
  error.value = "";
  notice.value = "";
  try {
    const name = serverName.value.trim() || url.replace(/^https?:\/\//, "");
    if (editing) {
      await putServer({
        ...editing,
        name,
        url,
        sealedToken: token ? await sealAgentKey(token, editing.id) : editing.sealedToken,
        updatedAt: Date.now(),
      });
    } else {
      const id = newId("srv");
      await putServer({
        id,
        name,
        url,
        sealedToken: await sealAgentKey(token, id),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    await loadServers();
    // Агенты сервера нужны сразу: пользователь идёт в чат.
    void loadAgents();
    resetServerForm();
    notice.value = editing
      ? t("connections.servers.updated")
      : t("connections.servers.saved");
  } catch (e) {
    error.value = describeError(e, t);
  } finally {
    serverBusy.value = false;
  }
}

/** Проверка сохранённого сервера: токен разворачиваем на устройстве. */
async function testServer(server: GenaServer): Promise<void> {
  if (!server.sealedToken) {
    serverStates.value[server.id] = { state: "fail", msg: t("connections.servers.tokenMissing") };
    return;
  }
  serverStates.value[server.id] = { state: "checking" };
  try {
    const token = await openAgentKey(server.sealedToken, server.id);
    const info = await checkGenaServer(server.url, token);
    await putServer({
      ...server,
      lastCheck: {
        at: Date.now(),
        name: info.name,
        version: info.version || undefined,
        sessions: info.sessions,
        role: info.role,
      },
    });
    await loadServers();
    serverStates.value[server.id] = {
      state: "ok",
      msg: t("connections.servers.ok", {
        name: info.name,
        version: info.version || "—",
        sessions: info.sessions,
      }) + (info.role === "guest" ? " · " + t("access.roleGuest") : ""),
    };
  } catch (e) {
    serverStates.value[server.id] = {
      state: "fail",
      msg: t("connections.servers.fail", {
        error: e instanceof Error ? e.message : String(e),
      }),
    };
  }
}

/** Строка снимка проверки в карточке сервера. */
function serverCheckLine(server: GenaServer): string {
  const check = server.lastCheck;
  if (!check) return "";
  return t("connections.servers.info", {
    version: check.version || "—",
    sessions: check.sessions ?? 0,
    when: new Date(check.at).toLocaleString(),
  });
}

async function removeServer(server: GenaServer): Promise<void> {
  confirmRemoveServerId.value = "";
  if (editingServerId.value === server.id) resetServerForm();
  delete serverStates.value[server.id];
  await deleteServer(server.id);
  await loadServers();
  void loadAgents();
}

/** id редактируемого агента (null — режим создания). */
const editingId = ref<string | null>(null);
/** Состояние проверки подключения по agentId. */
const testStates = ref<Record<string, { state: "testing" | "ok" | "fail"; msg?: string }>>({});

/** Ключи для повторного ввода при обновлении (по agentId). */
const keyDrafts = ref<Record<string, string>>({});

/** Агенты с готовым набором стандартных сообщений (кроме редактируемого). */
const agentsWithQuick = computed(() =>
  agents.value.filter(
    (agent) =>
      agent.id !== editingId.value && (agent.settings.quickReplies?.length ?? 0) > 0,
  ),
);

/** Сколько строк реально сохранится — для подсказки под полем. */
const quickRepliesCount = computed(() => normalizeQuickReplies(quickRepliesText.value).length);

const formTitle = computed(() =>
  editingId.value ? t("connections.editAgent") : t("connections.newAgent"),
);

const submitLabel = computed(() =>
  editingId.value ? t("connections.saveChanges") : t("connections.add"),
);

const savedProviders = computed(() =>
  agents.value.filter(
    (agent) =>
      agent.id !== editingId.value &&
      (agent.protocol === "openai" || agent.protocol === "model_pool"),
  ),
);

function providerModels(agentId: string): string[] {
  const provider = agents.value.find((agent) => agent.id === agentId);
  if (!provider) return [];
  if (provider.protocol === "openai") {
    const own =
      (provider.config as { model?: string } | undefined)?.model || provider.settings.llmModel;
    return own.trim() ? [own.trim()] : [];
  }
  const models = (provider.config as { models?: { id?: string }[] } | undefined)?.models ?? [];
  return models.map((item) => String(item.id ?? "").trim()).filter(Boolean);
}

const addressLabel = computed(() => {
  if (protocol.value === "openai" || protocol.value === "model_pool") return t("connections.field.baseUrl");
  if (protocol.value === "pico_ws") return t("connections.field.wsUrl");
  return t("connections.field.address");
});

const matchedProviderId = computed(() => providerByBaseUrl(address.value)?.id ?? "");

/** Ключ уже в форме или сохранён у редактируемого агента — можно спросить /models. */
const canListModels = computed(() => {
  if (!form.value.models) return false;
  if (!address.value.trim()) return false;
  if (apiKey.value.trim()) return true;
  if (!editingId.value) return false;
  if ((keyDrafts.value[editingId.value] ?? "").trim()) return true;
  return Boolean(agents.value.find((agent) => agent.id === editingId.value)?.sealedKey);
});

function applyProvider(event: Event): void {
  const id = (event.target as HTMLSelectElement).value;
  const provider = connectableProviders.find((item) => item.id === id);
  if (!provider) return;
  address.value = provider.baseUrl;
  listedModels.value = [];
}

function ensureModelRow(): void {
  if (protocol.value !== "openai" && protocol.value !== "model_pool") return;
  if (poolModels.value.length > 0) return;
  poolModels.value = [{ id: model.value.trim(), free: false, dailyLimit: 0 }];
}

function pickListedModel(event: Event): void {
  const id = (event.target as HTMLSelectElement).value;
  if (!id) return;
  ensureModelRow();
  if (protocol.value === "model_pool") {
    if (!poolModels.value.some((row) => row.id === id)) {
      poolModels.value.push({ id, free: false, dailyLimit: 0 });
    }
    if (poolModels.value.length === 1 && !poolModels.value[0].id) poolModels.value[0].id = id;
  } else if (poolModels.value.length > 0) {
    // Пул выключен: у подключения одна модель — выбор из списка её заменяет.
    poolModels.value[0].id = id;
  } else {
    poolModels.value = [{ id, free: false, dailyLimit: 0 }];
  }
  model.value = poolModels.value[0]?.id ?? id;
}

async function loadProviderModels(): Promise<void> {
  error.value = "";
  modelsBusy.value = true;
  listedModels.value = [];
  try {
    let key = apiKey.value.trim();
    if (!key && editingId.value) key = (keyDrafts.value[editingId.value] ?? "").trim();
    if (!key && editingId.value) {
      const agent = agents.value.find((item) => item.id === editingId.value);
      if (agent) key = await getAgentKey(agent);
    }
    if (!key) return;
    const ids = await fetchModelIds(address.value, key);
    listedModels.value = ids;
    if (ids.length === 0) error.value = t("connections.modelsNone");
  } catch (e) {
    error.value = describeError(e, t);
  } finally {
    modelsBusy.value = false;
  }
}

const addressPlaceholder = computed(() => {
  if (protocol.value === "openai" || protocol.value === "model_pool") return t("connections.field.baseUrlPlaceholder");
  if (protocol.value === "pico_ws") return t("connections.field.wsUrlPlaceholder");
  return t("connections.field.addressPlaceholder");
});

function resetForm(): void {
  name.value = "";
  address.value = "";
  apiKey.value = "";
  contextSize.value = 20;
  callLimit.value = 0;
  llmModel.value = "";
  quickRepliesText.value = "";
  privacy.value = "trusted";
  importFromId.value = "";
  model.value = "";
  systemPrompt.value = "";
  preferFree.value = false;
  poolModels.value = [];
  mixRoutes.value = [];
  protocol.value = "http_json";
  editingId.value = null;
}

function startEdit(agent: Agent): void {
  editingId.value = agent.id;
  name.value = agent.name;
  address.value = agent.address;
  contextSize.value = agent.settings.contextSize;
  callLimit.value = agent.settings.callLimit;
  llmModel.value = agent.settings.llmModel;
  quickRepliesText.value = (agent.settings.quickReplies ?? []).join("\n");
  privacy.value = resolvePrivacyMode(agent);
  importFromId.value = "";
  protocol.value = agent.protocol ?? "http_json";
  const cfg = agent.config as {
    model?: string;
    systemPrompt?: string;
    preferFree?: boolean;
    models?: { id?: string; free?: boolean; dailyLimit?: number }[];
    routes?: { agentId?: string; model?: string }[];
  } | undefined;
  model.value = cfg?.model ?? "";
  systemPrompt.value = cfg?.systemPrompt ?? "";
  preferFree.value = Boolean(cfg?.preferFree);
  poolModels.value = (cfg?.models ?? []).map((item) => ({
    id: String(item.id ?? ""),
    free: Boolean(item.free),
    dailyLimit: Number(item.dailyLimit) || 0,
  }));
  mixRoutes.value = (cfg?.routes ?? []).map((item) => ({
    agentId: String(item.agentId ?? ""),
    model: String(item.model ?? ""),
  }));
  error.value = "";
  notice.value = "";
}

/** Текст ошибки формы по коду проверки — без сырых сообщений из браузера. */
function formErrorText(errors: AgentFormError[]): string {
  if (errors.includes("addressMixed")) return t("connections.error.mixedContent");
  if (errors.includes("addressInvalid")) return t("connections.error.invalidUrl");
  return t("connections.missingFields");
}

async function submit(): Promise<void> {
  error.value = "";
  notice.value = "";
  const checked = validateAgentDraft(
    {
      name: name.value,
      address: address.value,
      contextSize: contextSize.value,
      callLimit: callLimit.value,
      llmModel: llmModel.value,
    },
    { protocol: protocol.value },
  );
  if (!checked.ok) {
    error.value = formErrorText(checked.errors);
    return;
  }

  let config: AgentConfig = {};
  if (protocol.value === "openai" || protocol.value === "model_pool") {
    const models = poolModels.value
      .map((item) => ({
        id: item.id.trim(),
        free: item.free,
        dailyLimit: Math.max(0, Math.round(Number(item.dailyLimit) || 0)),
      }))
      .filter((item) => item.id);
    if (models.length === 0) {
      const single = model.value.trim() || llmModel.value.trim();
      if (single) models.push({ id: single, free: false, dailyLimit: 0 });
    }
    if (models.length === 0) {
      error.value = t("connections.error.modelsEmpty");
      return;
    }
    const onePlain = models.length === 1 && !models[0].free && models[0].dailyLimit === 0;
    if (onePlain) {
      protocol.value = "openai";
      config = { model: models[0].id, systemPrompt: systemPrompt.value.trim() || undefined };
    } else if (protocol.value === "model_pool") {
      // Пул моделей временно выключен: сюда попадаем только при правке
      // старого подключения этого типа.
      config = {
        models,
        preferFree: preferFree.value,
        systemPrompt: systemPrompt.value.trim() || undefined,
      };
    } else {
      // Одна модель на подключение: лишние строки не сохраняются.
      config = { model: models[0].id, systemPrompt: systemPrompt.value.trim() || undefined };
    }
  } else if (protocol.value === "pico_ws") {
    config = { reconnect: true };
  } else if (protocol.value === "model_mix") {
    const routes = mixRoutes.value.filter((item) => item.agentId && item.model.trim());
    if (routes.length === 0) {
      error.value = t("connections.error.routesEmpty");
      return;
    }
    config = { routes, preferFree: preferFree.value };
  }

  const settings = {
    ...checked.values.settings,
    llmModel: protocol.value === "http_json" ? checked.values.settings.llmModel : "",
    quickReplies: normalizeQuickReplies(quickRepliesText.value),
  };

  try {
    if (editingId.value) {
      await updateAgent(editingId.value, {
        name: checked.values.name,
        address: protocol.value === "model_mix" ? "" : checked.values.address,
        settings,
        protocol: protocol.value,
        config,
        privacy: privacy.value,
      });
      notice.value = t("connections.updated");
    } else {
      const created = await createAgent({
        name: checked.values.name,
        address: protocol.value === "model_mix" ? "" : checked.values.address,
        apiKey: apiKey.value,
        settings,
        protocol: protocol.value,
        config,
        privacy: privacy.value,
      });
      if (apiKey.value && created.address) {
        await rememberAccount(created.id, created.address, apiKey.value);
      }
      notice.value = t("connections.added");
    }
    resetForm();
  } catch (e) {
    error.value = describeError(e, t);
  }
}

/** Взять стандартные сообщения у другого агента. */
function takeQuickReplies(): void {
  const source = agents.value.find((agent) => agent.id === importFromId.value);
  if (!source) return;
  const list = source.settings.quickReplies ?? [];
  if (list.length === 0) return;
  quickRepliesText.value = list.join("\n");
  notice.value = t("connections.quickImportDone", { name: source.name, count: list.length });
}

async function rememberAccount(agentId: string, address: string, apiKey: string): Promise<void> {
  try {
    const facts = await fetchAccount(address, apiKey);
    const snapshot: AccountSnapshot = { agentId, fetchedAt: Date.now(), ...facts };
    writeSnapshot(snapshot);
    accounts.value = { ...accounts.value, [agentId]: snapshot };
    writeModelPrices(await fetchModelPrices(address, apiKey));
  } catch {
    // Ключ уже сохранён: пустой баланс не откатывает его.
  }
}

async function saveKey(agentId: string): Promise<void> {
  error.value = "";
  notice.value = "";
  const next = keyDrafts.value[agentId] ?? "";
  try {
    await updateAgentKey(agentId, next);
    keyDrafts.value[agentId] = "";
    const agent = agents.value.find((item) => item.id === agentId);
    if (agent?.address && next) await rememberAccount(agent.id, agent.address, next);
    notice.value = t("connections.keyUpdated");
  } catch (e) {
    error.value = describeError(e, t);
  }
}









async function remove(agentId: string): Promise<void> {
  confirmRemoveId.value = "";
  await removeAgent(agentId);
}

async function testConnection(agent: Agent): Promise<void> {
  testStates.value[agent.id] = { state: "testing" };
  try {
    if (agent.protocol === "model_mix") {
      const route = (
        (agent.config as { routes?: { agentId: string; model: string }[] } | undefined)?.routes ?? []
      )[0];
      const provider = route && agents.value.find((item) => item.id === route.agentId);
      if (!provider || !route) {
        testStates.value[agent.id] = { state: "fail", msg: t("connections.error.routesEmpty") };
        return;
      }
      const key = await getAgentKey(provider);
      const result = await checkConnection(
        { ...provider, protocol: "openai", config: { model: route.model } },
        key,
      );
      testStates.value[agent.id] = result.ok
        ? { state: "ok", msg: t("connections.testOk") }
        : { state: "fail", msg: describeError(result.error, t) };
      return;
    }
    const key = await getAgentKey(agent);
    const result = await checkConnection(agent, key);
    if (result.ok) {
      testStates.value[agent.id] = { state: "ok", msg: t("connections.testOk") };
    } else {
      testStates.value[agent.id] = { state: "fail", msg: describeError(result.error, t) };
    }
  } catch (e) {
    testStates.value[agent.id] = { state: "fail", msg: describeError(e, t) };
  }
}

function protocolLabel(agent: { protocol?: Protocol }): string {
  return t(("connections.protocol." + (agent.protocol ?? "http_json")) as never);
}

function agentModel(agent: { settings: { llmModel: string }; config?: AgentConfig; protocol?: Protocol }): string {
  const cfg = agent.config as { model?: string; models?: unknown[]; routes?: unknown[] } | undefined;
  if (agent.protocol === "model_pool") return String(cfg?.models?.length ?? 0);
  if (agent.protocol === "model_mix") return String(cfg?.routes?.length ?? 0);
  return cfg?.model || agent.settings.llmModel || "—";
}

function moveRow<T>(list: T[], index: number, delta: number): void {
  const next = index + delta;
  if (next < 0 || next >= list.length) return;
  const [item] = list.splice(index, 1);
  if (item !== undefined) list.splice(next, 0, item);
}

function addPoolModel(): void {
  poolModels.value.push({ id: "", free: false, dailyLimit: 0 });
  // Пул моделей временно выключен: протокол в model_pool не переключаем.
  // if (poolModels.value.length > 1 && protocol.value === "openai") protocol.value = "model_pool";
}

function downloadFile(filename: string, body: string, type: string): void {
  const blob = new Blob([body], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function exportAgents(kind: "json" | "yaml"): void {
  error.value = "";
  const file = agentsFileFrom(agents.value);
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === "json") {
    downloadFile(`gena-agents-${stamp}.json`, serializeAgentsJson(file), "application/json");
  } else {
    downloadFile(`gena-agents-${stamp}.yaml`, serializeAgentsYaml(file), "application/yaml");
  }
  notice.value = t("connections.file.exported", { count: file.agents.length });
}

async function importAgents(event: Event): Promise<void> {
  error.value = "";
  notice.value = "";
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const incoming = parseAgentsFile(await file.text());
    const merged = mergeAgents(await listAgents(), incoming);
    for (const agent of merged.toWrite) await putAgent(agent);
    await loadAgents();
    notice.value = t("connections.file.imported", { added: merged.added, updated: merged.updated });
  } catch (e) {
    error.value = describeError(e, t);
  } finally {
    input.value = "";
  }
}

function exportServers(kind: "json" | "yaml"): void {
  error.value = "";
  const file = serversFileFrom(servers.value);
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === "json") {
    downloadFile(`gena-servers-${stamp}.json`, serializeServersJson(file), "application/json");
  } else {
    downloadFile(`gena-servers-${stamp}.yaml`, serializeServersYaml(file), "application/yaml");
  }
  notice.value = t("connections.servers.file.exported", { count: file.servers.length });
}

async function importServers(event: Event): Promise<void> {
  error.value = "";
  notice.value = "";
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const incoming = parseServersFile(await file.text());
    const merged = mergeServers(await listServers(), incoming);
    for (const server of merged.toWrite) await putServer(server);
    await loadServers();
    void loadAgents();
    notice.value = t("connections.servers.file.imported", {
      added: merged.added,
      updated: merged.updated,
    });
  } catch (e) {
    error.value = describeError(e, t);
  } finally {
    input.value = "";
  }
}

watch(protocol, () => {
  ensureModelRow();
});

function addMixRoute(): void {
  const provider = savedProviders.value[0];
  mixRoutes.value.push({
    agentId: provider?.id ?? "",
    model: provider ? (providerModels(provider.id)[0] ?? "") : "",
  });
}
</script>

<template>
  <section>
    <h2>{{ t("connections.title") }}</h2>
    <p class="muted">{{ t("connections.intro") }}</p>

    <h3 class="block-title">{{ t("connections.block.setup") }}</h3>
    <form class="card" @submit.prevent="submit">
      <h3>{{ formTitle }}</h3>
      <div class="pair">
        <div class="field">
          <label>{{ t("connections.field.name") }}</label>
          <input v-model="name" :placeholder="t('connections.field.namePlaceholder')" />
        </div>
        <div class="field">
          <label>{{ t("connections.protocolLabel") }}</label>
          <select v-model="protocol">
            <option value="http_json">{{ t("connections.protocol.http_json") }}</option>
            <option value="openai">{{ t("connections.protocol.openai") }}</option>
            <option value="pico_ws">{{ t("connections.protocol.pico_ws") }}</option>
            <!-- Пул и «сводка» временно выключены: вернуть — раскомментировать.
            <option value="model_pool">{{ t("connections.protocol.model_pool") }}</option>
            <option value="model_mix">{{ t("connections.protocol.model_mix") }}</option>
            -->
          </select>
        </div>
      </div>

      <div class="field" v-if="form.providerPreset">
        <label>{{ t("connections.field.providerPreset") }}</label>
        <select :value="matchedProviderId" @change="applyProvider">
          <option value="">{{ t("connections.field.providerCustom") }}</option>
          <option v-for="item in connectableProviders" :key="item.id" :value="item.id">
            {{ item.name }}
          </option>
        </select>
      </div>

      <div v-if="form.address" class="pair" :class="{ 'pair-one': editingId }">
        <div class="field">
          <label>{{ addressLabel }}</label>
          <input v-model="address" :placeholder="addressPlaceholder" />
        </div>
        <div class="field" v-if="!editingId">
          <label>{{ t("connections.field.key") }}</label>
          <input
            v-model="apiKey"
            type="password"
            :placeholder="t('connections.field.keyPlaceholder')"
            autocomplete="off"
          />
        </div>
      </div>

      <template v-if="form.providerPreset">
        <div class="field">
          <div class="model-head">
            <span>{{ t("connections.field.models") }}</span>
            <span>{{ t("connections.field.free") }}</span>
            <span>{{ t("connections.col.limits") }}</span>
            <span></span>
          </div>
          <div v-for="(row, index) in poolModels" :key="index" class="model-row">
            <input v-model="row.id" :placeholder="t('connections.field.llmModelPlaceholder')" list="provider-models" />
            <label class="check">
              <input v-model="row.free" type="checkbox" />
              <span class="check-label">{{ t("connections.field.free") }}</span>
            </label>
            <input v-model.number="row.dailyLimit" type="number" min="0" />
            <span class="model-actions">
              <button type="button" :disabled="index === 0" @click="moveRow(poolModels, index, -1)">↑</button>
              <button type="button" :disabled="index === poolModels.length - 1" @click="moveRow(poolModels, index, 1)">↓</button>
              <button type="button" :disabled="poolModels.length === 1" @click="poolModels.splice(index, 1)">{{ t("connections.removeRow") }}</button>
            </span>
          </div>
          <datalist id="provider-models">
            <option v-for="id in listedModels" :key="id" :value="id" />
          </datalist>
          <div class="key-row">
            <button v-if="protocol === 'model_pool'" type="button" @click="addPoolModel">{{ t("connections.addModel") }}</button>
            <button type="button" class="icon-btn" :disabled="!canListModels || modelsBusy" v-tip="modelsBusy ? t('connections.listingModels') : t('connections.listModels')" :aria-label="modelsBusy ? t('connections.listingModels') : t('connections.listModels')" @click="loadProviderModels">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 12h.01" />
                <path d="M3 18h.01" />
                <path d="M3 6h.01" />
                <path d="M8 12h13" />
                <path d="M8 18h13" />
                <path d="M8 6h13" />
              </svg>
            </button>
          </div>
          <select v-if="listedModels.length > 0" class="model-pick" value="" @change="pickListedModel">
            <option value="">{{ t("connections.pickModel") }}</option>
            <option v-for="id in listedModels" :key="id" :value="id">{{ id }}</option>
          </select>
          <p class="muted small">{{ t("connections.hint.pool") }}</p>
        </div>
        <label class="check">
          <input v-model="preferFree" type="checkbox" />
          {{ t("connections.preferFree") }}
        </label>
      </template>

      <template v-if="form.routes">
        <div class="field">
          <label>{{ t("connections.field.routes") }}</label>
          <div v-for="(row, index) in mixRoutes" :key="index" class="model-row">
            <select v-model="row.agentId" @change="row.model = providerModels(row.agentId)[0] ?? ''">
              <option value="">{{ t("connections.field.provider") }}</option>
              <option v-for="provider in savedProviders" :key="provider.id" :value="provider.id">
                {{ provider.name }}
              </option>
            </select>
            <select v-model="row.model">
              <option v-for="modelId in providerModels(row.agentId)" :key="modelId" :value="modelId">
                {{ modelId }}
              </option>
            </select>
            <button type="button" :disabled="index === 0" @click="moveRow(mixRoutes, index, -1)">↑</button>
            <button type="button" :disabled="index === mixRoutes.length - 1" @click="moveRow(mixRoutes, index, 1)">↓</button>
            <button type="button" @click="mixRoutes.splice(index, 1)">{{ t("connections.removeRow") }}</button>
          </div>
          <button type="button" :disabled="savedProviders.length === 0" @click="addMixRoute">
            {{ t("connections.addRoute") }}
          </button>
          <p class="muted small">{{ t("connections.hint.mix") }}</p>
        </div>
        <label class="check">
          <input v-model="preferFree" type="checkbox" />
          {{ t("connections.preferFree") }}
        </label>
      </template>

      <div class="row">
        <div class="field" v-if="form.contextSize">
          <label>{{ t("connections.field.contextSize") }}</label>
          <input v-model.number="contextSize" type="number" min="0" />
        </div>
        <div class="field" v-if="form.callLimit">
          <label>{{ t("connections.field.callLimit") }}</label>
          <input v-model.number="callLimit" type="number" min="0" />
        </div>
        <div class="field" v-if="form.llmModel">
          <label>{{ t("connections.field.llmModel") }}</label>
          <input v-model="llmModel" :placeholder="t('connections.field.llmModelPlaceholder')" />
        </div>
      </div>

      <div class="field">
        <label>{{ t("connections.field.privacy") }}</label>
        <select v-model="privacy">
          <option value="trusted">{{ t("connections.privacy.trusted") }}</option>
          <option value="tokens">{{ t("connections.privacy.tokens") }}</option>
          <option value="auto">{{ t("connections.privacy.auto") }}</option>
        </select>
        <p class="muted small">{{ t(`connections.hint.privacy.${privacy}`) }}</p>
      </div>
      <details class="extras">
        <summary>{{ t("connections.extras") }}</summary>
        <div v-if="form.providerPreset" class="field">
          <label>{{ t("connections.field.systemPrompt") }}</label>
          <input v-model="systemPrompt" type="text" />
        </div>
        <div class="field">
          <label>{{ t("connections.field.quickReplies") }}</label>
          <textarea
            v-model="quickRepliesText"
            rows="3"
            :placeholder="t('connections.field.quickRepliesPlaceholder')"
          ></textarea>
          <p class="muted small">
            {{ t("connections.quickRepliesNote", { count: quickRepliesCount, max: MAX_QUICK_REPLIES }) }}
          </p>
        </div>

      <div v-if="agentsWithQuick.length > 0" class="field">
        <label>{{ t("connections.quickImport") }}</label>
        <div class="key-row">
          <select v-model="importFromId">
            <option value="">{{ t("connections.quickImportPick") }}</option>
            <option v-for="other in agentsWithQuick" :key="other.id" :value="other.id">
              {{ other.name }}
            </option>
          </select>
          <button type="button" :disabled="!importFromId" @click="takeQuickReplies">
            {{ t("connections.quickImportTake") }}
          </button>
        </div>
      </div>
      </details>

      <p v-if="!form.contextSize" class="muted small">
        {{ t("connections.hint.picoContextIgnored") }}
      </p>

      <div class="actions">
        <button class="primary" type="submit">{{ submitLabel }}</button>
        <button v-if="editingId" type="button" @click="resetForm">
          {{ t("connections.cancelEdit") }}
        </button>
      </div>
      <p v-if="error" class="error">{{ error }}</p>
      <p v-if="notice" class="ok">{{ notice }}</p>
    </form>

    <div class="agent-head">
      <h3 class="block-title">{{ t("connections.list") }}</h3>
      <button
        type="button"
        class="icon-btn"
        v-tip="t('connections.file.saveJson')"
        :aria-label="t('connections.file.saveJson')"
        @click="exportAgents('json')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" />
          <path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />
        </svg>
      </button>
      <button
        type="button"
        class="icon-btn"
        v-tip="t('connections.file.saveYaml')"
        :aria-label="t('connections.file.saveYaml')"
        @click="exportAgents('yaml')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 12.5 8 15l2 2.5" />
          <path d="m14 12.5 2 2.5-2 2.5" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" />
        </svg>
      </button>
      <button
        type="button"
        class="icon-btn"
        v-tip="t('connections.file.load')"
        :aria-label="t('connections.file.load')"
        @click="agentsFileInput?.click()"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" x2="12" y1="3" y2="15" />
        </svg>
      </button>
      <input
        ref="agentsFileInput"
        class="file-input"
        type="file"
        accept=".json,.yaml,.yml,application/json,application/yaml"
        @change="importAgents"
      />
    </div>
    <p class="muted small">{{ t("connections.file.note") }}</p>
    <p v-if="agents.length === 0" class="muted">{{ t("connections.empty") }}</p>
    <div v-for="agent in agents" :key="agent.id" class="card">
      <div class="agent-head">
        <strong>{{ agent.name }}</strong>
        <span class="badge">{{ protocolLabel(agent) }}</span>
        <button
          class="icon-btn"
          v-tip="t('connections.edit')"
          :aria-label="t('connections.edit')"
          @click="startEdit(agent)"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
            <path d="m15 5 4 4" />
          </svg>
        </button>
        <button
          class="icon-btn"
          :disabled="testStates[agent.id]?.state === 'testing'"
          v-tip="testStates[agent.id]?.state === 'testing' ? t('connections.testing') : t('connections.test')"
          :aria-label="testStates[agent.id]?.state === 'testing' ? t('connections.testing') : t('connections.test')"
          @click="testConnection(agent)"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 22v-5" />
            <path d="M9 8V2" />
            <path d="M15 8V2" />
            <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
          </svg>
        </button>
        <button
          class="icon-btn danger"
          v-tip="t('connections.remove')"
          :aria-label="t('connections.remove')"
          @click="confirmRemoveId = agent.id"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 6h18" />
            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
            <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
            <line x1="10" x2="10" y1="11" y2="17" />
            <line x1="14" x2="14" y1="11" y2="17" />
          </svg>
        </button>
      </div>
      <div v-if="agent.address" class="muted">{{ agent.address }}</div>
      <div class="muted small">
        {{
          t("connections.summary", {
            contextSize: agent.settings.contextSize,
            callLimit: agent.settings.callLimit,
            model: agentModel(agent),
          })
        }}
      </div>
      <details v-if="!protocolForm(agent.protocol).routes" class="extras">
        <summary>{{ t("connections.updateKey") }}</summary>
        <p v-if="accounts[agent.id]?.expiresAt" class="muted small">
          {{ t("connections.col.expires") }}: {{ accounts[agent.id].expiresAt }}
        </p>
        <div class="key-row">
          <input
            v-model="keyDrafts[agent.id]"
            type="password"
            :placeholder="agent.sealedKey ? t('connections.keySaved') : t('connections.keyMissing')"
            autocomplete="off"
          />
          <button
            type="button"
            class="icon-btn"
            v-tip="t('connections.updateKey')"
            :aria-label="t('connections.updateKey')"
            @click="saveKey(agent.id)"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </button>
        </div>
      </details>
      <p
        v-if="testStates[agent.id] && testStates[agent.id].state !== 'testing'"
        class="small"
        :class="testStates[agent.id].state === 'ok' ? 'ok' : 'error'"
      >
        {{ testStates[agent.id].msg }}
      </p>
    </div>
    <hr class="block-split" />

    <div class="agent-head">
      <h3 class="block-title">{{ t("connections.servers.title") }}</h3>
      <button
        type="button"
        class="icon-btn"
        v-tip="t('connections.file.saveJson')"
        :aria-label="t('connections.file.saveJson')"
        @click="exportServers('json')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" />
          <path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />
        </svg>
      </button>
      <button
        type="button"
        class="icon-btn"
        v-tip="t('connections.file.saveYaml')"
        :aria-label="t('connections.file.saveYaml')"
        @click="exportServers('yaml')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 12.5 8 15l2 2.5" />
          <path d="m14 12.5 2 2.5-2 2.5" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" />
        </svg>
      </button>
      <button
        type="button"
        class="icon-btn"
        v-tip="t('connections.file.load')"
        :aria-label="t('connections.file.load')"
        @click="serversFileInput?.click()"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" x2="12" y1="3" y2="15" />
        </svg>
      </button>
      <input
        ref="serversFileInput"
        class="file-input"
        type="file"
        accept=".json,.yaml,.yml,application/json,application/yaml"
        @change="importServers"
      />
    </div>
    <p class="muted">{{ t("connections.servers.lead") }}</p>
    <p class="muted small">{{ t("connections.servers.file.note") }}</p>

    <div class="card">
      <h3>{{ serverFormTitle }}</h3>
      <div class="pair">
        <div class="field">
          <label>{{ t("connections.servers.name") }}</label>
          <input v-model="serverName" :placeholder="t('connections.servers.name')" />
        </div>
        <div class="field">
          <label>{{ t("connections.servers.url") }}</label>
          <input v-model="serverUrl" placeholder="https://gena.example.com" inputmode="url" />
        </div>
      </div>
      <div class="field">
        <label>{{ t("connections.servers.token") }}</label>
        <input
          v-model="serverToken"
          type="password"
          autocomplete="off"
          :placeholder="editingServerId ? t('connections.servers.tokenKeep') : '•••'"
        />
      </div>
      <p
        v-if="serverCheck.state !== 'idle'"
        class="small"
        :class="serverCheck.state === 'ok' ? 'ok' : serverCheck.state === 'fail' ? 'error' : 'muted'"
      >
        {{ serverCheck.state === "checking" ? t("connections.servers.checking") : serverCheck.msg }}
      </p>
      <div class="row-actions">
        <button type="button" :disabled="serverCheck.state === 'checking'" @click="checkServer">
          {{ serverCheck.state === "checking" ? t("connections.servers.checking") : t("connections.servers.check") }}
        </button>
        <button type="button" :disabled="serverBusy" @click="saveServer">
          {{ serverSaveLabel }}
        </button>
        <button v-if="editingServerId" type="button" :disabled="serverBusy" @click="resetServerForm">
          {{ t("connections.cancelEdit") }}
        </button>
      </div>
      <p class="muted small">{{ t("connections.servers.hint") }}</p>
    </div>

    <p v-if="servers.length === 0" class="muted">{{ t("connections.servers.empty") }}</p>
    <div v-for="server in servers" :key="server.id" class="card server-card">
      <div class="agent-head">
        <strong>{{ server.name }}</strong>
        <span v-if="server.lastCheck?.role === 'guest'" class="badge">{{ t("access.roleGuest") }}</span>
        <span v-if="!server.sealedToken" class="badge">{{ t("connections.servers.tokenMissingShort") }}</span>
        <button
          type="button"
          class="icon-btn"
          v-tip="t('access.title')"
          :aria-label="t('access.title')"
          @click="accessServerId = server.id"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="7.5" cy="16.5" r="3.5" />
            <path d="M10 14 20 4" />
            <path d="m17 7 3 3" />
            <path d="m14 10 3 3" />
          </svg>
        </button>
        <button
          type="button"
          class="icon-btn"
          v-tip="t('connections.edit')"
          :aria-label="t('connections.edit')"
          @click="startEditServer(server)"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
            <path d="m15 5 4 4" />
          </svg>
        </button>
        <button
          type="button"
          class="icon-btn"
          :disabled="serverStates[server.id]?.state === 'checking'"
          v-tip="serverStates[server.id]?.state === 'checking' ? t('connections.testing') : t('connections.test')"
          :aria-label="serverStates[server.id]?.state === 'checking' ? t('connections.testing') : t('connections.test')"
          @click="testServer(server)"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 22v-5" />
            <path d="M9 8V2" />
            <path d="M15 8V2" />
            <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
          </svg>
        </button>
        <button
          type="button"
          class="icon-btn danger"
          v-tip="t('connections.remove')"
          :aria-label="t('connections.remove')"
          @click="confirmRemoveServerId = server.id"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 6h18" />
            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
            <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
            <line x1="10" x2="10" y1="11" y2="17" />
            <line x1="14" x2="14" y1="11" y2="17" />
          </svg>
        </button>
      </div>
      <div class="muted">{{ server.url }}</div>
      <div v-if="server.lastCheck" class="muted small">{{ serverCheckLine(server) }}</div>
      <p
        v-if="serverStates[server.id] && serverStates[server.id].state !== 'checking'"
        class="small"
        :class="serverStates[server.id].state === 'ok' ? 'ok' : 'error'"
      >
        {{ serverStates[server.id].msg }}
      </p>
    </div>

    <div class="card">
      <div class="agent-head">
        <strong>{{ t("connections.privacy.title") }}</strong>
        <span class="badge" :class="{ ok: privacyModelReady }">
          {{ privacyModelReady ? t("connections.privacy.badgeOn") : t("connections.privacy.badgeOff") }}
        </span>
      </div>
      <div class="small muted" style="margin-bottom: 10px">{{ t("connections.privacy.lead") }}</div>

      <div class="pair">
        <div class="field">
          <label>{{ t("connections.privacy.address") }}</label>
          <input v-model="privacyModelForm.address" placeholder="http://127.0.0.1:11434/v1" />
        </div>
        <div class="field">
          <label>{{ t("connections.privacy.model") }}</label>
          <input v-model="privacyModelForm.model" placeholder="scan-model" />
        </div>
      </div>

      <div class="field">
        <label>{{ t("connections.privacy.key") }}</label>
        <input
          v-model="privacyModelKeyInput"
          type="password"
          autocomplete="off"
          :placeholder="
            privacyModelHasKey
              ? t('connections.privacy.keySaved')
              : t('connections.privacy.keyEmpty')
          "
        />
      </div>

      <label class="check">
        <input v-model="privacyModelForm.enabled" type="checkbox" />
        {{ t("connections.privacy.enabled") }}
      </label>

      <label class="check">
        <input
          type="checkbox"
          :checked="confirmPlainSend"
          @change="onConfirmPlainSendChange"
        />
        {{ t("connections.privacy.confirmPlainSend") }}
      </label>

      <div class="actions">
        <button type="button" @click="savePrivacyModelSettings">
          {{ t("connections.privacy.save") }}
        </button>
        <button
          type="button"
          :disabled="privacyModelStatus === 'checking'"
          @click="testPrivacyModel"
        >
          {{
            privacyModelStatus === "checking"
              ? t("connections.testing")
              : t("connections.privacy.check")
          }}
        </button>
        <span v-if="privacyModelSaved" class="small ok">{{ t("connections.privacy.saved") }}</span>
        <span v-if="privacyModelStatus === 'ok'" class="small ok">
          {{ privacyModelStatusText }}
        </span>
        <span v-if="privacyModelStatus === 'error'" class="small error">
          {{ privacyModelStatusText }}
        </span>
      </div>
    </div>

    <hr class="block-split" />
    <h3 class="block-title">Кнопки команд</h3>
    <p class="small">
      Команды и короткие подтверждения в ответах ассистента можно нажать.
      Формат — тройка: <b>что в чате = подпись = что отправить</b>. У команды
      подпись видна при наведении, у фразы — вместо её текста. Третье поле
      необязательно: без него клик отправляет саму команду или фразу.
    </p>

    <label class="check check-lg">
      <input v-model="commandButtonSettings.enabled" type="checkbox" />
      Показывать кнопки команд
    </label>

    <label class="field">
      <span class="field-label">Slash-команды (одна на строку: «/cmd = подпись = что отправить», «%s» — аргумент; третье поле необязательно)</span>
      <textarea
        v-model="commandButtonSettings.slashCommands"
        rows="6"
        placeholder="/approve <арг> = Подтвердить %s = /approve %s&#10;/vault = Статус сейфа"
      ></textarea>
    </label>

    <label class="field">
      <span class="field-label">Фразы-подтверждения (одна на строку: «regex = подпись = что отправить»; третье поле необязательно)</span>
      <textarea
        v-model="commandButtonSettings.phrases"
        rows="5"
        placeholder="согласен[?!.]* = Ответить «Да» = Да&#10;делать\s*[!?] = Делать?"
      ></textarea>
    </label>

    <hr class="block-split" />
    <h3 class="block-title">{{ t("connections.notify.title") }}</h3>
    <p class="small">{{ t("connections.notify.lead") }}</p>

    <label class="check">
      <input v-model="noticeAnswer" type="checkbox" />
      {{ t("connections.notify.answer") }}
    </label>

    <label class="check">
      <input v-model="noticeOnlyHidden" type="checkbox" />
      {{ t("connections.notify.onlyHidden") }}
    </label>

    <p class="small">{{ noticePermissionText }}</p>

    <div class="actions">
      <button v-if="noticePermission === 'default'" type="button" @click="allowNotifications">
        {{ t("connections.notify.allow") }}
      </button>
      <button
        type="button"
        :disabled="noticePermission !== 'granted'"
        @click="testNotification"
      >
        {{ t("connections.notify.test") }}
      </button>
      <span v-if="noticeTestResult === 'sent'" class="small ok">
        {{ t("connections.notify.testSent") }}
      </span>
      <span v-if="noticeTestResult === 'failed'" class="small error">
        {{ t("connections.notify.testFailed") }}
      </span>
    </div>

    <h4 class="block-title">{{ t("connections.notify.push.title") }}</h4>
    <p class="small">{{ t("connections.notify.push.lead") }}</p>

    <div v-if="servers.length" class="field">
      <label>{{ t("connections.servers.title") }}</label>
      <select v-model="pushServerId">
        <option v-for="server in servers" :key="server.id" :value="server.id">
          {{ server.name }}
        </option>
      </select>
    </div>

    <label class="check">
      <input v-model="noticePushMessages" type="checkbox" />
      {{ t("connections.notify.push.messages") }}
    </label>

    <label class="check">
      <input v-model="noticePushAccess" type="checkbox" />
      {{ t("connections.notify.push.access") }}
    </label>

    <p class="small">{{ pushStatusText }}</p>

    <div class="actions">
      <button
        type="button"
        :disabled="!pushServer || pushBusy || pushStatus === 'on'"
        @click="connectPush"
      >
        {{ t("connections.notify.push.on") }}
      </button>
      <button
        type="button"
        :disabled="!pushServer || pushBusy || pushStatus !== 'on'"
        @click="disconnectPush"
      >
        {{ t("connections.notify.push.off") }}
      </button>
      <button
        type="button"
        :disabled="!pushServer || pushBusy || pushStatus !== 'on'"
        @click="testPush"
      >
        {{ t("connections.notify.push.test") }}
      </button>
      <span v-if="pushMessage" class="small" :class="pushFailed ? 'error' : 'ok'">
        {{ pushMessage }}
      </span>
    </div>

    <AccessModal
      :open="Boolean(accessServer)"
      :server="accessServer"
      @close="accessServerId = ''"
    />
    <ConfirmModal
      :open="Boolean(confirmRemoveServer)"
      :title="t('connections.servers.remove')"
      :message="
        confirmRemoveServer
          ? t('connections.servers.removeConfirm', { name: confirmRemoveServer.name })
          : ''
      "
      :confirm-label="t('connections.servers.remove')"
      :cancel-label="t('chat.cancel')"
      @confirm="confirmRemoveServer && removeServer(confirmRemoveServer); confirmRemoveServerId = ''"
      @cancel="confirmRemoveServerId = ''"
    />
    <ConfirmModal
      :open="Boolean(confirmRemoveAgent)"
      :title="t('connections.removeConfirmTitle')"
      :message="
        confirmRemoveAgent
          ? t('connections.removeConfirmText', { name: confirmRemoveAgent.name })
          : ''
      "
      :confirm-label="t('connections.remove')"
      :cancel-label="t('chat.cancel')"
      @confirm="confirmRemoveAgent && remove(confirmRemoveAgent.id); confirmRemoveId = ''"
      @cancel="confirmRemoveId = ''"
    />
  </section>
</template>

<style scoped>
.row-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.server-card strong {
  display: block;
  margin-bottom: 2px;
}
.card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
}
.row,
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-items: end;
}
.pair-one {
  grid-template-columns: minmax(0, 1fr);
}
.row {
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
}
@media (max-width: 720px) {
  .row,
  .pair {
    grid-template-columns: minmax(0, 1fr);
  }
  .card {
    padding: 12px;
  }
  .card h3,
  .block-title {
    font-size: 1.05rem;
  }
  .actions button,
  .key-row button {
    min-height: 40px;
  }
}
.actions {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 10px;
  flex-wrap: wrap;
}
.agent-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  flex-wrap: wrap;
}
.agent-head strong {
  margin-right: auto;
}
.badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--panel-2);
  border: 1px solid var(--border);
  white-space: nowrap;
}
.small {
  font-size: 12px;
}
.key-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
}
.key-row input,
.key-row select {
  flex: 1;
  min-width: 0;
}
.model-head,
.model-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 7.5rem 6.5rem auto;
  gap: 8px;
  align-items: center;
}
.model-head {
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 6px;
}
.model-row {
  margin-bottom: 8px;
}
.model-row input,
.model-row select {
  min-width: 0;
  width: 100%;
}
.model-actions {
  display: flex;
  gap: 4px;
}
.warn {
  color: var(--danger);
  margin: 0 0 12px;
}

.check {
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: flex-start;
  text-align: left;
  margin: 0;
  width: auto;
}
/* Общее правило `input { width: 100% }` растягивало чек-бокс на всю строку
   и выбрасывало подпись на перенос — галочка должна быть по размеру. */
.check input[type="checkbox"] {
  width: auto;
  flex: 0 0 auto;
  margin: 0;
}
/* Чекбокс «Кнопки команд»: подпись мельче окружающего текста и сливалась
   с комментарием под ней — крупнее шрифт и отступ от комментария. */
.check.check-lg {
  font-size: 15px;
  font-weight: 600;
  margin: 8px 0 4px;
}
.model-row .check-label {
  display: none;
}
@media (max-width: 720px) {
  .model-head {
    display: none;
  }
  .model-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .model-row .check-label {
    display: inline;
  }
}
.extras {
  margin-top: 8px;
}
.extras summary {
  cursor: pointer;
  color: var(--muted, #8b93a1);
  font-size: 13px;
}
.sheet-wrap {
  overflow-x: auto;
}
.sheet {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.sheet th,
.sheet td {
  text-align: start;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.sheet h3,
.card h3 {
  margin: 0;
}
.agent-head h3 {
  margin-right: auto;
}
.block-title {
  margin: 18px 0 10px;
}
.refresh-at {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}
.sheet-price {
  white-space: pre-line;
  min-width: 0;
  font-size: 12px;
  line-height: 1.35;
}
.block-split {
  border: 0;
  height: 1px;
  background: var(--muted);
  opacity: 0.55;
  margin: 28px 0 8px;
}
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
}
.icon-btn.danger {
  color: var(--danger, #c44747);
}
.spin {
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.file-input {
  display: none;
}
.model-pick {
  margin-top: 8px;
  width: 100%;
}
</style>
