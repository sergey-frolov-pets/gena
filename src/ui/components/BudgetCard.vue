<script setup lang="ts">
/** Карточка подключения: каждый бюджет строкой, полоса там, где известен потолок. */
import { computed } from "vue";
import { useLocale } from "@/i18n";
import type { LocaleKey } from "@/i18n/types";
import type { BudgetCard } from "@/application/provider-budgets";
import { budgetLevel, budgetPercent, type Budget, type BudgetKind } from "@/domain/provider-budget";

const props = defineProps<{ card: BudgetCard; error?: string }>();
const emit = defineEmits<{ manual: []; topUp: [] }>();
const { t, locale } = useLocale();

const KIND: Record<BudgetKind, LocaleKey> = {
  balance: "budget.kind.balance",
  granted: "budget.kind.granted",
  key: "budget.kind.key",
  member: "budget.kind.member",
  workspace: "budget.kind.workspace",
  freeRequests: "budget.kind.freeRequests",
  calls: "budget.kind.calls",
  other: "budget.kind.other",
};

const now = Date.now();
const blocked = computed(() => (props.card.snapshot?.blocked ?? []).filter((item) => item.until > now));

function money(value: number, currency: string): string {
  try {
    return value.toLocaleString(locale.value, { style: "currency", currency, currencyDisplay: "narrowSymbol" });
  } catch {
    // Код валюты не из ISO 4217: показываем как прислал провайдер.
    return `${value.toFixed(2)} ${currency}`;
  }
}

function amount(budget: Budget, value: number): string {
  return budget.unit === "money" ? money(value, budget.currency ?? "USD") : value.toLocaleString(locale.value);
}

function when(ms: number): string {
  return new Date(ms).toLocaleString(locale.value, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
</script>

<template>
  <article class="budget-card">
    <header>
      <h4>{{ card.name }}</h4>
      <span v-if="card.host" class="host">{{ card.host }}</span>
    </header>

    <ul v-if="card.budgets.length > 0">
      <li v-for="(budget, index) in card.budgets" :key="index" :class="`level-${budgetLevel(budget)}`">
        <div class="line">
          <span class="what">
            <template v-if="budget.label">{{ budget.label }}</template>
            <template v-else>{{ t(KIND[budget.kind]) }}</template>
          </span>
          <span class="left">
            <strong>{{ amount(budget, budget.remaining) }}</strong>
            <span v-if="budget.limit !== undefined" class="of">
              {{ t("budget.of", { limit: amount(budget, budget.limit) }) }}
            </span>
          </span>
        </div>
        <div v-if="budgetPercent(budget) !== null" class="bar" aria-hidden="true">
          <i :style="{ width: `${budgetPercent(budget)}%` }" />
        </div>
        <div v-if="(budget.label && budget.kind === 'calls') || budget.resetsAt" class="note">
          <span v-if="budget.label && budget.kind === 'calls'">{{ t("budget.kind.calls") }}</span>
          <span v-if="budget.resetsAt">{{ t("budget.resets", { when: when(budget.resetsAt) }) }}</span>
        </div>
      </li>
    </ul>

    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="card.gap" class="note">{{ t(`budget.gap.${card.gap}`) }}</p>
    <p v-else-if="card.snapshot?.balanceHidden" class="note">{{ t("budget.balanceHidden") }}</p>

    <p v-if="card.snapshot?.spent" class="note">
      {{
        t("budget.spent", {
          day: money(card.snapshot.spent.day, "USD"),
          month: money(card.snapshot.spent.month, "USD"),
        })
      }}
    </p>
    <p v-for="item in blocked" :key="item.model" class="note">
      {{ t("budget.blocked", { model: item.model, when: when(item.until) }) }}
    </p>
    <p v-if="card.snapshot?.expiresAt" class="note">
      {{ t("budget.keyUntil", { when: card.snapshot.expiresAt }) }}
    </p>

    <footer>
      <a v-if="card.topUpUrl" :href="card.topUpUrl" target="_blank" rel="noopener noreferrer" @click="emit('topUp')">
        {{ t(card.gap === "noApi" ? "budget.cabinet" : "connections.topUp") }}
      </a>
      <button v-if="card.gap === 'noApi'" type="button" class="link" @click="emit('manual')">
        {{ t("budget.enterManual") }}
      </button>
      <span v-if="card.snapshot" class="at">{{ when(card.snapshot.fetchedAt) }}</span>
    </footer>
  </article>
</template>

<style scoped>
.budget-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 14px 16px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
}
header {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
h4 {
  margin: 0;
  font-size: 15px;
  overflow-wrap: anywhere;
}
.host {
  margin-inline-start: auto;
  color: var(--muted);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
ul {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 14px;
}
.what {
  min-width: 0;
  overflow-wrap: anywhere;
}
.left {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: 5px;
  font-variant-numeric: tabular-nums;
}
.left strong {
  font-size: 16px;
}
.of,
.note,
.at {
  color: var(--muted);
  font-size: 12px;
}
.note {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 12px;
  margin: 0;
  overflow-wrap: anywhere;
}
.bar {
  height: 6px;
  margin: 6px 0 4px;
  overflow: hidden;
  background: var(--panel-2);
  border-radius: 3px;
}
.bar i {
  display: block;
  height: 100%;
  background: var(--ok);
  border-radius: 3px;
}
.level-low .bar i {
  background: var(--budget-low);
}
.level-low strong {
  color: var(--budget-low);
}
.level-empty strong {
  color: var(--danger);
}
.error {
  margin: 0;
}
footer {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 14px;
  margin-top: auto;
  font-size: 13px;
}
footer a {
  color: var(--accent);
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
}
.at {
  margin-inline-start: auto;
}
</style>
