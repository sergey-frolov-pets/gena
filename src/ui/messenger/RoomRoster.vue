<script setup lang="ts">
/**
 * Состав места или комнаты: люди, модели и агенты.
 * Человека добавляет только владелец или админ.
 */
import { computed, ref } from "vue";
import { useLocale } from "@/i18n";
import { LOCAL_PERSON_ID, type RosterRow } from "@/domain/messenger/roster";
import type { EngageEntry } from "@/domain/messenger/room";
import { ROLE_AUTONOMOUS, ROLE_CODE, type MemberStatus } from "@/domain/messenger/member";

const props = defineProps<{
  rows: RosterRow[];
  canAddPerson: boolean;
  channel?: boolean;
  /** Чат, проект и канал: владелец отмечает, кого можно звать. */
  engageable?: boolean;
  engageIds?: string[];
  engage?: EngageEntry[];
  canManage?: boolean;
  roomCapTokens?: number;
  roomCapMoney?: number;
  localPeople?: boolean;
  serverPeople?: boolean;
  canAddOwnModel?: boolean;
  ownModels?: { id: string; name: string }[];
  needAccess?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  "add-person": [name: string, accessId: string];
  "open-person": [id: string, name: string];
  "toggle-engage": [memberId: string];
  "set-role": [memberId: string, role: string];
  "set-limit": [memberId: string, field: "limitTokens" | "limitMoney", value: string];
  "add-own-model": [memberId: string];
}>();

const { t } = useLocale();
const personName = ref("");
const personAccess = ref("");
const ownModelId = ref("");

const people = computed(() => props.rows.filter((row) => row.kind === "person"));
const models = computed(() => props.rows.filter((row) => row.kind === "model"));
const agents = computed(() => props.rows.filter((row) => row.kind === "agent"));
/** Перечень вовлечения есть у канала и у чата, не только у канала. */
const canEngage = computed(() => Boolean((props.channel || props.engageable) && props.canManage));

function statusLabel(status: MemberStatus | null): string {
  if (status === "owner") return t("messenger.statusOwner");
  if (status === "admin") return t("messenger.statusAdmin");
  if (status === "member") return t("messenger.statusMember");
  return "";
}

function roleLabel(role: string | undefined): string {
  if (role === ROLE_CODE) return t("messenger.roleCode");
  if (role === ROLE_AUTONOMOUS) return t("messenger.roleAutonomous");
  return role ?? "";
}

function engaged(id: string): boolean {
  return (props.engageIds ?? []).includes(id);
}

function engageOf(id: string): EngageEntry | undefined {
  return (props.engage ?? []).find((item) => item.memberId === id);
}

function personOpens(id: string): boolean {
  return id !== LOCAL_PERSON_ID && Boolean(props.localPeople || props.serverPeople);
}

function submitPerson(): void {
  const name = personName.value.trim();
  if (!name) return;
  if (props.needAccess && !personAccess.value.trim()) return;
  emit("add-person", name, personAccess.value.trim());
  personName.value = "";
  personAccess.value = "";
}

function submitOwnModel(): void {
  if (!ownModelId.value) return;
  emit("add-own-model", ownModelId.value);
  ownModelId.value = "";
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

    <p v-if="channel && ((roomCapTokens ?? 0) > 0 || (roomCapMoney ?? 0) > 0)" class="roster__note">
      <template v-if="(roomCapTokens ?? 0) > 0">{{ t("messenger.roomCapTokens") }}: {{ roomCapTokens }}</template>
      <template v-if="(roomCapTokens ?? 0) > 0 && (roomCapMoney ?? 0) > 0"> · </template>
      <template v-if="(roomCapMoney ?? 0) > 0">{{ t("messenger.roomCapMoney") }}: {{ roomCapMoney }}</template>
    </p>

    <p class="roster__label">{{ t("messenger.people") }}</p>
    <div v-for="row in people" :key="row.id" class="roster__row">
      <button
        v-if="personOpens(row.id)"
        type="button"
        class="roster__person"
        @click="emit('open-person', row.id, row.name)"
      >
        {{ row.name }}
      </button>
      <span v-else>{{ row.name }}</span>
      <small>{{ statusLabel(row.status) }}<template v-if="row.role"> · {{ roleLabel(row.role) }}</template></small>
      <select
        v-if="channel && canManage"
        class="roster__role"
        :value="row.role ?? ''"
        :aria-label="t('messenger.role')"
        @change="emit('set-role', row.id, ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ t("messenger.roleNone") }}</option>
        <option :value="ROLE_CODE">{{ t("messenger.roleCode") }}</option>
        <option :value="ROLE_AUTONOMOUS">{{ t("messenger.roleAutonomous") }}</option>
      </select>
    </div>
    <form v-if="canAddPerson" class="roster__add" @submit.prevent="submitPerson">
      <input v-model="personName" type="text" :placeholder="t('messenger.personName')" />
      <input
        v-if="needAccess"
        v-model="personAccess"
        type="text"
        :placeholder="t('messenger.personAccess')"
      />
      <button type="submit">{{ t("messenger.addPerson") }}</button>
    </form>
    <p v-else class="roster__note">{{ t("messenger.peopleOwnerOnly") }}</p>

    <p class="roster__label">{{ t("messenger.models") }}</p>
    <p v-if="models.length === 0" class="roster__note">{{ t("messenger.rosterEmpty") }}</p>
    <div v-for="row in models" :key="row.id" class="roster__row">
      <span>{{ row.name }}</span>
      <small>{{ statusLabel(row.status) }}<template v-if="row.role"> · {{ roleLabel(row.role) }}</template></small>
      <label v-if="canEngage" class="roster__engage">
        <input type="checkbox" :checked="engaged(row.id)" @change="emit('toggle-engage', row.id)" />
        <span>{{ t("messenger.engage") }}</span>
      </label>
      <template v-if="canEngage && engaged(row.id)">
        <input
          class="roster__limit"
          type="number"
          min="0"
          :value="engageOf(row.id)?.limitTokens ?? ''"
          :placeholder="t('messenger.capTokens')"
          :aria-label="t('messenger.capTokens')"
          @change="emit('set-limit', row.id, 'limitTokens', ($event.target as HTMLInputElement).value)"
        />
        <input
          class="roster__limit"
          type="number"
          min="0"
          step="0.01"
          :value="engageOf(row.id)?.limitMoney ?? ''"
          :placeholder="t('messenger.capMoney')"
          :aria-label="t('messenger.capMoney')"
          @change="emit('set-limit', row.id, 'limitMoney', ($event.target as HTMLInputElement).value)"
        />
      </template>
      <select
        v-if="channel && canManage"
        class="roster__role"
        :value="row.role ?? ''"
        :aria-label="t('messenger.role')"
        @change="emit('set-role', row.id, ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ t("messenger.roleNone") }}</option>
        <option :value="ROLE_CODE">{{ t("messenger.roleCode") }}</option>
        <option :value="ROLE_AUTONOMOUS">{{ t("messenger.roleAutonomous") }}</option>
      </select>
    </div>

    <p class="roster__label">{{ t("messenger.agents") }}</p>
    <p v-if="agents.length === 0" class="roster__note">{{ t("messenger.rosterEmpty") }}</p>
    <div v-for="row in agents" :key="row.id" class="roster__row">
      <span>{{ row.name }}</span>
      <small>{{ statusLabel(row.status) }}<template v-if="row.role"> · {{ roleLabel(row.role) }}</template></small>
      <label v-if="canEngage" class="roster__engage">
        <input type="checkbox" :checked="engaged(row.id)" @change="emit('toggle-engage', row.id)" />
        <span>{{ t("messenger.engage") }}</span>
      </label>
      <template v-if="canEngage && engaged(row.id)">
        <input
          class="roster__limit"
          type="number"
          min="0"
          :value="engageOf(row.id)?.limitTokens ?? ''"
          :placeholder="t('messenger.capTokens')"
          :aria-label="t('messenger.capTokens')"
          @change="emit('set-limit', row.id, 'limitTokens', ($event.target as HTMLInputElement).value)"
        />
        <input
          class="roster__limit"
          type="number"
          min="0"
          step="0.01"
          :value="engageOf(row.id)?.limitMoney ?? ''"
          :placeholder="t('messenger.capMoney')"
          :aria-label="t('messenger.capMoney')"
          @change="emit('set-limit', row.id, 'limitMoney', ($event.target as HTMLInputElement).value)"
        />
      </template>
      <select
        v-if="channel && canManage"
        class="roster__role"
        :value="row.role ?? ''"
        :aria-label="t('messenger.role')"
        @change="emit('set-role', row.id, ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ t("messenger.roleNone") }}</option>
        <option :value="ROLE_CODE">{{ t("messenger.roleCode") }}</option>
        <option :value="ROLE_AUTONOMOUS">{{ t("messenger.roleAutonomous") }}</option>
      </select>
    </div>

    <form v-if="canAddOwnModel && (ownModels?.length ?? 0) > 0" class="roster__add" @submit.prevent="submitOwnModel">
      <select v-model="ownModelId" :aria-label="t('messenger.addOwnModel')">
        <option value="">{{ t("messenger.addOwnModel") }}</option>
        <option v-for="item in ownModels" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      <button type="submit">{{ t("messenger.addOwnModel") }}</button>
    </form>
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
.roster__person {
  border: 0;
  background: transparent;
  padding: 0;
  text-align: left;
  color: inherit;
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
.roster__add,
.roster__engage {
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: flex-start;
  width: auto;
}
.roster__engage input {
  width: 1rem;
  height: 1rem;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  flex: 0 0 auto;
}
.roster__add button {
  border: 1px solid var(--border);
  background: var(--panel-2);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 13px;
}
.roster__role,
.roster__limit {
  align-self: flex-start;
  max-width: 100%;
}
</style>
