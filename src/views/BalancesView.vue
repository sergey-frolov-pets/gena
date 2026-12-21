<script setup lang="ts">
/**
 * «Баланс» — отдельная вкладка: сколько денег у провайдеров и цены моделей.
 * Раньше это жило внизу «Подключений» и мешало настройке агентов.
 */
import { computed, onMounted, ref } from "vue";
import { agents, getAgentKey } from "@/lib/app/store";
import { describeError } from "@/lib/app/errors";
import { useLocale } from "@/i18n";
import {
  fetchAccount,
  fetchModelPrices,
  providerProfile,
  readModelPrices,
  readModelPricesAt,
  readSnapshots,
  writeModelPrices,
  writeSnapshot,
  type AccountSnapshot,
} from "@/domain/provider-account";
import { capabilitiesOfProtocol, modelSourceOf } from "@/domain/protocol";
import { reportSiteClick } from "@/analytics/usage";
import { listSubscriptionRemainders } from "@/application/subscription-spend";
import type { ManualSubscription, SubscriptionKind } from "@/domain/messenger/subscription";
import { putSubscription } from "@/storage/db";
import { newId } from "@/shared/id";

const { t, locale } = useLocale();

const accounts = ref<Record<string, AccountSnapshot>>({});
const prices = ref<Record<string, string>>({});
const pricesUpdatedAt = ref(0);
const busy = ref(false);
const error = ref("");
const manuals = ref<Array<ManualSubscription & { remaining: number }>>([]);
const manualTitle = ref("");
const manualKind = ref<SubscriptionKind>("vps");
const manualUnit = ref<ManualSubscription["unit"]>("money");
const manualRemaining = ref(0);
const manualExpires = ref("");

async function reloadManuals(): Promise<void> {
  manuals.value = await listSubscriptionRemainders(prices.value);
}

onMounted(() => {
  accounts.value = readSnapshots();
  prices.value = readModelPrices();
  pricesUpdatedAt.value = readModelPricesAt();
  void reloadManuals();
});

/** Провайдеры, у которых есть ключ и адрес: только у них бывает баланс. */
const budgetAgents = computed(() =>
  agents.value.filter(
    (agent) =>
      capabilitiesOfProtocol(agent.protocol).balance &&
      Boolean(agent.sealedKey) &&
      Boolean(agent.address),
  ),
);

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

/** Обновить балансы и цены: по одному запросу на провайдера, ошибки не валят остальные. */
async function refreshBudget(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    for (const agent of budgetAgents.value) {
      const key = await getAgentKey(agent);
      if (!key) continue;
      try {
        const facts = await fetchAccount(agent.address, key);
        const snapshot: AccountSnapshot = { agentId: agent.id, fetchedAt: Date.now(), ...facts };
        writeSnapshot(snapshot);
        accounts.value = { ...accounts.value, [agent.id]: snapshot };
      } catch (e) {
        error.value = describeError(e, t);
      }
      try {
        const more = await fetchModelPrices(agent.address, key);
        if (Object.keys(more).length > 0) {
          writeModelPrices(more);
          prices.value = { ...prices.value, ...more };
          pricesUpdatedAt.value = readModelPricesAt();
        }
      } catch {
        // Прайс необязателен: баланс уже записан.
      }
    }
  } finally {
    busy.value = false;
  }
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
    baselineRemaining: manualRemaining.value,
    baselineAt: now,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
    updatedAt: now,
  });
  manualTitle.value = "";
  manualRemaining.value = 0;
  manualExpires.value = "";
  await reloadManuals();
}

function manualRemainLabel(row: ManualSubscription & { remaining: number }): string {
  if (row.unit === "tokens") return `${row.remaining} ${t("subscriptions.unitTokens")}`;
  if (row.unit === "days") return `${row.remaining} ${t("subscriptions.unitDays")}`;
  return `${row.remaining}${row.currency ? ` ${row.currency}` : ""}`;
}
</script>

<template>
  <section>
    <h2>{{ t("subscriptions.title") }}</h2>
    <p class="muted">{{ t("subscriptions.lead") }}</p>

    <div class="agent-head">
      <h3 class="block-title">{{ t("connections.block.prices") }}</h3>
      <span v-if="pricesUpdatedLabel" class="refresh-at">
        {{ t("connections.refreshedAt", { when: pricesUpdatedLabel }) }}
      </span>
      <button
        type="button"
        class="icon-btn"
        :disabled="busy || budgetAgents.length === 0"
        v-tip="busy ? t('connections.refreshing') : t('connections.refresh')"
        :aria-label="busy ? t('connections.refreshing') : t('connections.refresh')"
        @click="refreshBudget"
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

    <p v-if="error" class="error">{{ error }}</p>

    <div class="card">
      <h3>{{ t("connections.modelsTable") }}</h3>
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

    <div class="card">
      <h3>{{ t("connections.budgetTable") }}</h3>
      <p v-if="budgetAgents.length === 0" class="muted">{{ t("connections.budgetEmpty") }}</p>
      <div v-else class="sheet-wrap">
        <table class="sheet">
          <thead>
            <tr>
              <th>{{ t("connections.col.provider") }}</th>
              <th>{{ t("connections.col.money") }}</th>
              <th>{{ t("connections.col.freeLimits") }}</th>
              <th>{{ t("connections.col.expires") }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="agent in budgetAgents" :key="agent.id">
              <td>{{ agent.name }}</td>
              <td>{{ dash(accounts[agent.id]?.money ?? "") }}</td>
              <td>{{ dash(accounts[agent.id]?.free ?? "") }}</td>
              <td>{{ dash(accounts[agent.id]?.expiresAt ?? "") }}</td>
              <td>
                <a
                  v-if="providerProfile(agent.address).topUpUrl"
                  :href="providerProfile(agent.address).topUpUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  @click="reportSiteClick(providerProfile(agent.address).kind)"
                >{{ t("connections.topUp") }}</a>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>{{ t("subscriptions.manual") }}</h3>
      <p v-if="manuals.length === 0" class="muted">{{ t("subscriptions.manualEmpty") }}</p>
      <div v-else class="sheet-wrap">
        <table class="sheet">
          <thead>
            <tr>
              <th>{{ t("subscriptions.row") }}</th>
              <th>{{ t("subscriptions.kind") }}</th>
              <th>{{ t("subscriptions.remaining") }}</th>
              <th>{{ t("subscriptions.expires") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in manuals" :key="row.id">
              <td>{{ row.title }}</td>
              <td>{{ row.kind === "vps" ? t("subscriptions.kindVps") : t("subscriptions.kindProvider") }}</td>
              <td>{{ manualRemainLabel(row) }}</td>
              <td>{{ row.expiresAt ? new Date(row.expiresAt).toLocaleString() : t("messenger.inviteNoExpiry") }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <form class="manual-form" @submit.prevent="addManual">
        <input v-model="manualTitle" type="text" :placeholder="t('subscriptions.row')" />
        <select v-model="manualKind">
          <option value="provider">{{ t("subscriptions.kindProvider") }}</option>
          <option value="vps">{{ t("subscriptions.kindVps") }}</option>
        </select>
        <select v-model="manualUnit">
          <option value="money">{{ t("subscriptions.unitMoney") }}</option>
          <option value="tokens">{{ t("subscriptions.unitTokens") }}</option>
          <option value="days">{{ t("subscriptions.unitDays") }}</option>
        </select>
        <input v-model.number="manualRemaining" type="number" min="0" step="0.01" :placeholder="t('subscriptions.remaining')" />
        <input v-model="manualExpires" type="datetime-local" :aria-label="t('subscriptions.expires')" />
        <button type="submit">{{ t("subscriptions.add") }}</button>
      </form>
    </div>

    <p class="muted small">{{ t("balances.note") }}</p>
  </section>
</template>

<style scoped>
.manual-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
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
.agent-head .block-title {
  margin-bottom: 0;
}
.refresh-at {
  color: var(--muted);
  font-size: 12px;
  margin-left: auto;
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
