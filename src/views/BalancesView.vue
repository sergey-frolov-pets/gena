<script setup lang="ts">
/**
 * «Подписки»: бюджеты всех подключений карточками, ручные остатки и цены моделей.
 */
import { computed, nextTick, onMounted, ref, watch } from "vue";
import BudgetCardView from "@/ui/components/BudgetCard.vue";
import ConfirmModal from "@/components/ConfirmModal.vue";
import { agents, getAgentKey } from "@/lib/app/store";
import { describeError } from "@/lib/app/errors";
import { useLocale } from "@/i18n";
import {
  fetchModelPrices,
  providerProfile,
  readModelPrices,
  readModelPricesAt,
  readSnapshots,
  writeModelPrices,
  writeSnapshot,
  type AccountSnapshot,
} from "@/domain/provider-account";
import { modelSourceOf } from "@/domain/protocol";
import { reportSiteClick } from "@/analytics/usage";
import { askBudget, canAskBudget, listBudgetCards, type BudgetCard } from "@/application/provider-budgets";
import { listSubscriptionRemainders } from "@/application/subscription-spend";
import { GatewayBudgetUnsupportedError } from "@/infrastructure/transports/pico-budget";
import type { Agent } from "@/domain/agent";
import type { ManualSubscription, SubscriptionKind } from "@/domain/messenger/subscription";
import { deleteSubscription, putSubscription } from "@/storage/db";
import { newId } from "@/shared/id";

const { t, locale } = useLocale();

const accounts = ref<Record<string, AccountSnapshot>>({});
const prices = ref<Record<string, string>>({});
const pricesUpdatedAt = ref(0);
const busy = ref(false);
/** Ошибка запроса по каждому подключению: сбой одного не прячет остальные. */
const errors = ref<Record<string, string>>({});
const cards = ref<BudgetCard[]>([]);
const cardsReady = ref(false);

type ManualRow = ManualSubscription & { remaining: number };
const manuals = ref<ManualRow[]>([]);
const removing = ref<ManualRow | null>(null);
const manualOpen = ref(false);
const manualTitleField = ref<HTMLInputElement | null>(null);
const manualCurrency = ref("USD");
const CURRENCIES = ["USD", "EUR", "RUB", "CNY"];
/** Снимок старше этого обновляется сам при открытии вкладки. */
const STALE_MS = 15 * 60 * 1000;
const manualTitle = ref("");
const manualKind = ref<SubscriptionKind>("vps");
const manualUnit = ref<ManualSubscription["unit"]>("money");
const manualRemaining = ref(0);
const manualExpires = ref("");

async function reloadManuals(): Promise<void> {
  manuals.value = await listSubscriptionRemainders(prices.value);
}

async function reloadCards(): Promise<void> {
  cards.value = await listBudgetCards(agents.value, accounts.value);
  cardsReady.value = true;
}

onMounted(async () => {
  accounts.value = readSnapshots();
  prices.value = readModelPrices();
  pricesUpdatedAt.value = readModelPricesAt();
  void reloadManuals();
  await reloadCards();
  const stale = askable.value.filter(
    (agent) => Date.now() - (accounts.value[agent.id]?.fetchedAt ?? 0) > STALE_MS,
  );
  if (stale.length > 0) await refresh(stale);
});

watch(agents, () => void reloadCards());

const askable = computed(() => agents.value.filter(canAskBudget));
/** Прайс `/models` отдают и те провайдеры, что молчат про баланс. */
const refreshable = computed(() => agents.value.filter((agent) => canAskBudget(agent) || hasPrices(agent)));

function hasPrices(agent: Agent): boolean {
  return modelSourceOf(agent.protocol) !== "none" && Boolean(agent.sealedKey) && Boolean(agent.address);
}

const modelLines = computed(() => {
  const lines: { key: string; provider: string; model: string; limit: string }[] = [];
  for (const agent of agents.value) {
    const source = modelSourceOf(agent.protocol);
    if (source === "single") {
      const modelId = (
        (agent.config as { model?: string } | undefined)?.model || agent.settings.llmModel
      ).trim();
      if (!modelId) continue;
      lines.push({
        key: `${agent.id}:${modelId}`,
        provider: agent.name,
        model: modelId,
        limit: limitLabel(false, agent.settings.callLimit),
      });
    }
    if (source === "pool") {
      const models =
        (agent.config as { models?: { id?: string; free?: boolean; dailyLimit?: number }[] } | undefined)
          ?.models ?? [];
      for (const item of models) {
        const modelId = String(item.id ?? "").trim();
        if (!modelId) continue;
        lines.push({
          key: `${agent.id}:${modelId}`,
          provider: agent.name,
          model: modelId,
          limit: limitLabel(Boolean(item.free), Number(item.dailyLimit) || 0),
        });
      }
    }
  }
  return lines;
});

function limitLabel(free: boolean, daily: number): string {
  const cap = daily > 0 ? t("connections.limitPerDay", { n: daily }) : t("connections.limitNone");
  return free ? `${t("connections.limitFree")} · ${cap}` : cap;
}

function dash(value: string): string {
  return value || t("connections.unknown");
}

function priceFor(model: string): string {
  const direct = prices.value[model];
  if (direct) return direct;
  const lower = model.toLowerCase();
  const key = Object.keys(prices.value).find((item) => item.toLowerCase() === lower);
  return key ? prices.value[key] : "";
}

const pricesUpdatedLabel = computed(() =>
  pricesUpdatedAt.value
    ? new Date(pricesUpdatedAt.value).toLocaleString(locale.value, {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "",
);

async function refreshBudget(agent: Agent, key: string): Promise<void> {
  try {
    const snapshot = await askBudget(agent, key);
    writeSnapshot(snapshot);
    accounts.value = { ...accounts.value, [agent.id]: snapshot };
    const { [agent.id]: _gone, ...rest } = errors.value;
    errors.value = rest;
  } catch (e) {
    const text = e instanceof GatewayBudgetUnsupportedError ? t("budget.gatewayOld") : describeError(e, t);
    errors.value = { ...errors.value, [agent.id]: text };
  }
}

async function refreshPrices(agent: Agent, key: string): Promise<void> {
  try {
    const more = await fetchModelPrices(agent.address, key);
    if (Object.keys(more).length === 0) return;
    writeModelPrices(more);
    prices.value = { ...prices.value, ...more };
    pricesUpdatedAt.value = readModelPricesAt();
  } catch {
    // Прайс необязателен: бюджет от него не зависит.
  }
}

/** Обновить бюджеты и цены: все подключения разом, ошибка остаётся в своей карточке. */
async function refresh(list: readonly Agent[]): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await Promise.all(
      list.map(async (agent) => {
        let key: string;
        try {
          key = await getAgentKey(agent);
        } catch (e) {
          errors.value = { ...errors.value, [agent.id]: describeError(e, t) };
          return;
        }
        if (!key) return;
        await Promise.all([
          canAskBudget(agent) ? refreshBudget(agent, key) : undefined,
          hasPrices(agent) ? refreshPrices(agent, key) : undefined,
        ]);
      }),
    );
  } finally {
    busy.value = false;
  }
  await Promise.all([reloadCards(), reloadManuals()]);
}

/** Провайдер молчит про остаток: открываем форму с его именем. */
async function enterManual(name: string): Promise<void> {
  manualTitle.value = name;
  manualKind.value = "provider";
  manualUnit.value = "money";
  manualOpen.value = true;
  await nextTick();
  manualTitleField.value?.focus();
}

async function removeManual(): Promise<void> {
  const row = removing.value;
  removing.value = null;
  if (!row) return;
  await deleteSubscription(row.id);
  await reloadManuals();
}

async function addManual(): Promise<void> {
  const title = manualTitle.value.trim();
  if (!title || !(manualRemaining.value >= 0)) return;
  const now = Date.now();
  const expiresAt = manualExpires.value ? Date.parse(manualExpires.value) : undefined;
  await putSubscription({
    id: newId("sub"),
    kind: manualKind.value,
    title,
    unit: manualUnit.value,
    currency: manualUnit.value === "money" ? manualCurrency.value : undefined,
    baselineRemaining: manualRemaining.value,
    baselineAt: now,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
    updatedAt: now,
  });
  manualTitle.value = "";
  manualRemaining.value = 0;
  manualExpires.value = "";
  manualOpen.value = false;
  await reloadManuals();
}

function manualRemainLabel(row: ManualRow): string {
  if (row.unit === "money") {
    return row.remaining.toLocaleString(locale.value, {
      style: "currency",
      // Старые строки записаны без валюты; расход из них вычитается в долларах.
      currency: row.currency ?? "USD",
      currencyDisplay: "narrowSymbol",
    });
  }
  if (row.unit === "days") {
    return row.remaining.toLocaleString(locale.value, { style: "unit", unit: "day", unitDisplay: "long" });
  }
  return `${row.remaining.toLocaleString(locale.value)} ${t("subscriptions.unitTokens").toLocaleLowerCase(locale.value)}`;
}

function manualExpiry(row: ManualRow): string {
  if (!row.expiresAt) return t("messenger.inviteNoExpiry");
  const when = new Date(row.expiresAt).toLocaleDateString(locale.value, { dateStyle: "medium" });
  return t(row.expiresAt < Date.now() ? "budget.ended" : "budget.until", { when });
}
</script>

<template>
  <section>
    <div class="agent-head">
      <h2>{{ t("subscriptions.title") }}</h2>
      <button
        type="button"
        class="icon-btn"
        :disabled="busy || refreshable.length === 0"
        v-tip="busy ? t('connections.refreshing') : t('connections.refresh')"
        :aria-label="busy ? t('connections.refreshing') : t('connections.refresh')"
        @click="refresh(refreshable)"
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          :class="{ spin: busy }"
        >
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </svg>
      </button>
    </div>

    <p class="muted">{{ t("subscriptions.lead") }}</p>

    <p v-if="cardsReady && cards.length === 0 && manuals.length === 0" class="muted">{{ t("budget.empty") }}</p>
    <div class="budget-grid">
      <BudgetCardView
        v-for="card in cards"
        :key="card.agentId"
        :card="card"
        :error="errors[card.agentId]"
        @manual="enterManual(card.name)"
        @top-up="card.host && reportSiteClick(providerProfile(`https://${card.host}`).kind)"
      />
      <article v-for="row in manuals" :key="row.id" class="manual-card">
        <header>
          <h4>{{ row.title }}</h4>
          <span class="small muted">
            {{ row.kind === "vps" ? t("subscriptions.kindVps") : t("subscriptions.kindProvider") }}
          </span>
        </header>
        <div class="manual-line">
          <span>{{ t("subscriptions.remaining") }}</span>
          <strong :class="{ spent: row.remaining <= 0 }">{{ manualRemainLabel(row) }}</strong>
        </div>
        <footer>
          <span class="small" :class="row.expiresAt && row.expiresAt < Date.now() ? 'spent' : 'muted'">
            {{ manualExpiry(row) }}
          </span>
          <button type="button" class="link" @click="removing = row">{{ t("budget.remove") }}</button>
        </footer>
      </article>
    </div>

    <details class="card" :open="manualOpen" @toggle="manualOpen = ($event.target as HTMLDetailsElement).open">
      <summary>{{ t("budget.manualTitle") }}</summary>
      <form class="manual-form" @submit.prevent="addManual">
        <label>
          {{ t("subscriptions.row") }}
          <input ref="manualTitleField" v-model="manualTitle" type="text" required />
        </label>
        <label>
          {{ t("subscriptions.kind") }}
          <select v-model="manualKind">
            <option value="provider">{{ t("subscriptions.kindProvider") }}</option>
            <option value="vps">{{ t("subscriptions.kindVps") }}</option>
          </select>
        </label>
        <label>
          {{ t("subscriptions.remaining") }}
          <span class="pair">
            <input v-model.number="manualRemaining" type="number" min="0" step="0.01" required />
            <select v-model="manualUnit" :aria-label="t('subscriptions.remaining')">
              <option value="money">{{ t("subscriptions.unitMoney") }}</option>
              <option value="tokens">{{ t("subscriptions.unitTokens") }}</option>
              <option value="days">{{ t("subscriptions.unitDays") }}</option>
            </select>
          </span>
        </label>
        <label v-if="manualUnit === 'money'">
          {{ t("budget.currency") }}
          <select v-model="manualCurrency">
            <option v-for="code in CURRENCIES" :key="code" :value="code">{{ code }}</option>
          </select>
        </label>
        <label>
          {{ t("subscriptions.expires") }}
          <input v-model="manualExpires" type="date" />
        </label>
        <button type="submit" class="primary">{{ t("subscriptions.add") }}</button>
      </form>
    </details>

    <div class="card">
      <div class="agent-head">
        <h3>{{ t("budget.modelsTitle") }}</h3>
        <span v-if="pricesUpdatedLabel" class="refresh-at">
          {{ t("connections.refreshedAt", { when: pricesUpdatedLabel }) }}
        </span>
      </div>
      <p v-if="modelLines.length === 0" class="muted">{{ t("connections.modelsEmptyTable") }}</p>
      <div v-else class="sheet-wrap">
        <table class="sheet">
          <thead>
            <tr>
              <th>{{ t("connections.col.provider") }}</th>
              <th>{{ t("connections.col.model") }}</th>
              <th>{{ t("connections.col.price") }}</th>
              <th>{{ t("connections.col.limits") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="line in modelLines" :key="line.key">
              <td>{{ line.provider }}</td>
              <td>{{ line.model }}</td>
              <td class="sheet-price">{{ dash(priceFor(line.model)) }}</td>
              <td>{{ line.limit }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="Object.keys(prices).length === 0" class="muted small">
          {{ t("balances.noPrices") }}
        </p>
      </div>
    </div>

    <p class="muted small">{{ t("balances.note") }}</p>

    <ConfirmModal
      :open="Boolean(removing)"
      :title="t('budget.remove')"
      :message="removing ? t('budget.removeConfirm', { name: removing.title }) : ''"
      :confirm-label="t('budget.remove')"
      :cancel-label="t('chat.cancel')"
      @confirm="removeManual"
      @cancel="removing = null"
    />
  </section>
</template>

<style scoped>
.budget-grid {
  /* Колонки, а не сетка: карточки разной высоты, и ряд не оставляет пустот. */
  columns: 300px;
  column-gap: 12px;
  margin-bottom: 16px;
}
.budget-grid > * {
  break-inside: avoid;
  margin-bottom: 12px;
}
.manual-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
}
.manual-card h4 {
  margin: 0;
  font-size: 15px;
  overflow-wrap: anywhere;
}
.manual-card header,
.manual-card footer,
.manual-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 14px;
}
.manual-card footer {
  margin-top: auto;
}
.manual-line strong {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}
.spent {
  color: var(--danger);
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 13px;
}
summary {
  cursor: pointer;
}
.manual-form {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
  align-items: end;
  gap: 12px;
  margin-top: 12px;
}
.manual-form label {
  margin: 0;
}
.pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
}
.agent-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.agent-head h2,
.agent-head h3 {
  margin: 0;
}
.agent-head .icon-btn {
  margin-inline-start: auto;
}
.refresh-at {
  color: var(--muted);
  font-size: 12px;
  margin-inline-start: auto;
}
.sheet-wrap {
  overflow-x: auto;
}
.sheet {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.sheet th,
.sheet td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.sheet-price {
  font-variant-numeric: tabular-nums;
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.small {
  font-size: 12px;
}
</style>
