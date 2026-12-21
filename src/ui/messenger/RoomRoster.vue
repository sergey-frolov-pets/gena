<script setup lang="ts">
/**
 * Состав места или комнаты: люди, модели и агенты.
 * Человека добавляет только владелец или админ; живой переписки с людьми ещё нет.
 */
import { computed } from "vue";
import { useLocale } from "@/i18n";
import type { RosterRow } from "@/domain/messenger/roster";
import type { MemberStatus } from "@/domain/messenger/member";

const props = defineProps<{
  rows: RosterRow[];
  canAddPerson: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t } = useLocale();

const people = computed(() => props.rows.filter((row) => row.kind === "person"));
const models = computed(() => props.rows.filter((row) => row.kind === "model"));
const agents = computed(() => props.rows.filter((row) => row.kind === "agent"));

function statusLabel(status: MemberStatus | null): string {
  if (status === "owner") return t("messenger.statusOwner");
  if (status === "admin") return t("messenger.statusAdmin");
  if (status === "member") return t("messenger.statusMember");
  return "";
}
</script>

<template>
  <aside class="roster" :aria-label="t('messenger.roster')">
    <header class="roster__head">
      <strong>{{ t("messenger.roster") }}</strong>
      <button type="button" class="roster__close" @click="emit('close')">
        {{ t("messenger.rosterClose") }}
      </button>
    </header>

    <p class="roster__label">{{ t("messenger.people") }}</p>
    <p v-for="row in people" :key="row.id" class="roster__row">
      <span>{{ row.name }}</span>
      <small>{{ statusLabel(row.status) }}<template v-if="row.role"> · {{ row.role }}</template></small>
    </p>
    <p class="roster__note">
      {{ canAddPerson ? t("messenger.peopleLater") : t("messenger.peopleOwnerOnly") }}
    </p>

    <p class="roster__label">{{ t("messenger.models") }}</p>
    <p v-if="models.length === 0" class="roster__note">{{ t("messenger.rosterEmpty") }}</p>
    <p v-for="row in models" :key="row.id" class="roster__row">
      <span>{{ row.name }}</span>
      <small>{{ statusLabel(row.status) }}<template v-if="row.role"> · {{ row.role }}</template></small>
    </p>

    <p class="roster__label">{{ t("messenger.agents") }}</p>
    <p v-if="agents.length === 0" class="roster__note">{{ t("messenger.rosterEmpty") }}</p>
    <p v-for="row in agents" :key="row.id" class="roster__row">
      <span>{{ row.name }}</span>
      <small>{{ statusLabel(row.status) }}<template v-if="row.role"> · {{ row.role }}</template></small>
    </p>
  </aside>
</template>

<style scoped>
.roster {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow: auto;
  padding: 8px;
  background: var(--panel);
}
.roster__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.roster__close {
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 4px 6px;
}
.roster__label {
  margin: 8px 4px 0;
  color: var(--muted);
  font-size: 12px;
}
.roster__row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 6px 4px;
}
.roster__row small,
.roster__note {
  color: var(--muted);
  font-size: 12px;
}
.roster__note {
  margin: 0;
  padding: 4px;
}
</style>
