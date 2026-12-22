<script setup lang="ts">
/**
 * Роли канала: справочник проекта, исполнители, необязательный порядок работы.
 * Тест рисует схему и делает короткий ход первой моделью или агентом.
 * Создание записывает правила промпта и скрипт очереди ролей.
 */
import { computed, ref, watch } from "vue";
import {
  extractMermaid,
  fallbackDiagram,
  parseWorkflowScript,
  roleOrderFromDiagram,
  workflowPromptText,
  workflowScriptText,
  type ChannelRoleSeat,
  type RoleDelegate,
} from "@/domain/messenger/channel-roles";
import type { Room } from "@/domain/messenger/room";
import type { Project } from "@/storage/types";
import type { Agent } from "@/storage/types";
import { getAgentKey } from "@/lib/app/store";
import { sendToAgent } from "@/lib/agent/agent-client";
import { putProject, putRoom } from "@/storage/db";
import { newId } from "@/shared/id";
import { useLocale } from "@/i18n";

const props = defineProps<{
  room: Room;
  project: Project | null;
  members: { id: string; name: string }[];
  agents: Agent[];
  canManage: boolean;
  canDelegate: boolean;
  selfId: string;
}>();

const emit = defineEmits<{
  saved: [];
}>();

const { t } = useLocale();
const seats = ref<ChannelRoleSeat[]>([]);
const workflowText = ref("");
const diagram = ref("");
const diagramSvg = ref("");
const trial = ref("");
const error = ref("");
const busy = ref(false);
const newRole = ref("");
const delegateAgent = ref("");

const projectRoles = computed(() => props.project?.roles ?? []);
const savedScript = computed(() => parseWorkflowScript(props.room.workflowScript));
const savedQueue = computed(() => {
  const script = savedScript.value;
  if (!script) return "";
  return script.order
    .map((roleId) => seats.value.find((seat) => seat.roleId === roleId)?.roleName || roleId)
    .join(" → ");
});

watch(
  () => props.room,
  (room, previous) => {
    seats.value = (room.channelRoles ?? []).map((seat) => ({ ...seat, memberIds: [...seat.memberIds] }));
    if (!previous || previous.id !== room.id) {
      workflowText.value = room.workflowText ?? "";
      diagram.value = room.workflowMermaid ?? "";
      trial.value = room.workflowTrial ?? "";
      return;
    }
    if (room.workflowText) workflowText.value = room.workflowText;
    if (room.workflowMermaid) diagram.value = room.workflowMermaid;
    if (room.workflowTrial) trial.value = room.workflowTrial;
  },
  { immediate: true },
);

function toggleSeat(roleId: string, roleName: string): void {
  const found = seats.value.find((seat) => seat.roleId === roleId);
  if (found) seats.value = seats.value.filter((seat) => seat.roleId !== roleId);
  else seats.value = [...seats.value, { roleId, roleName, memberIds: [] }];
}

function toggleMember(roleId: string, memberId: string): void {
  seats.value = seats.value.map((seat) => {
    if (seat.roleId !== roleId) return seat;
    const has = seat.memberIds.includes(memberId);
    return {
      ...seat,
      memberIds: has ? seat.memberIds.filter((id) => id !== memberId) : [...seat.memberIds, memberId],
    };
  });
}

async function addRole(): Promise<void> {
  const name = newRole.value.trim();
  if (!name || !props.canManage) return;
  const role = { id: newId("role"), name };
  if (props.project) {
    const roles = [...(props.project.roles ?? []), role];
    await putProject({ ...props.project, roles, updatedAt: Date.now() });
  }
  seats.value = [...seats.value, { roleId: role.id, roleName: role.name, memberIds: [] }];
  newRole.value = "";
  await persistSeats();
}

async function persistSeats(): Promise<void> {
  await putRoom({
    ...props.room,
    channelRoles: seats.value,
    workflowText: workflowText.value.trim() || undefined,
    updatedAt: Date.now(),
  });
  emit("saved");
}

function trialAgent(): Agent | null {
  for (const entry of props.room.engage ?? []) {
    const engaged = props.agents.find((agent) => agent.id === entry.memberId);
    if (engaged) return engaged;
  }
  const ids = new Set(props.members.map((member) => member.id));
  return props.agents.find((agent) => ids.has(agent.id)) ?? props.agents[0] ?? null;
}

async function renderDiagram(source: string): Promise<void> {
  if (!source.trim()) {
    diagramSvg.value = "";
    return;
  }
  const mermaid = (await import("mermaid")).default;
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "neutral" });
  const rendered = await mermaid.render(`channel-roles-${props.room.id}`, source);
  diagramSvg.value = rendered.svg;
}

async function runTest(): Promise<void> {
  const agent = trialAgent();
  if (!agent) {
    error.value = t("messenger.workflowNeedAgent");
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    const key = await getAgentKey(agent);
    const roles = seats.value.map((seat) => seat.roleName).join(", ");
    const drawn = await sendToAgent(agent, key, {
      message: `Роли канала: ${roles}. Порядок работы: ${workflowText.value || "по кругу"}. Верни только mermaid flowchart, узлы — имена ролей.`,
      sessionId: `role-test-${props.room.id}`,
      settings: agent.settings,
      history: [],
    });
    const nextDiagram = extractMermaid(drawn.reply) || fallbackDiagram(seats.value);
    diagram.value = nextDiagram;
    await renderDiagram(nextDiagram);
    const first = seats.value[0]?.roleName || agent.name;
    const played = await sendToAgent(agent, key, {
      message: `Короткий пробный ход. Ответь одним предложением от роли «${first}».`,
      sessionId: `role-trial-${props.room.id}`,
      settings: agent.settings,
      history: [],
    });
    trial.value = played.reply.trim();
  } catch {
    error.value = t("messenger.workflowFailed");
  } finally {
    busy.value = false;
  }
}

async function createWorkflow(): Promise<void> {
  if (!props.canManage) return;
  const source = diagram.value.trim() || fallbackDiagram(seats.value);
  const order = roleOrderFromDiagram(source, seats.value);
  const prompt = workflowPromptText({
    seats: seats.value,
    workflowText: workflowText.value,
    diagram: source,
    order,
  });
  await putRoom({
    ...props.room,
    channelRoles: seats.value,
    workflowText: workflowText.value.trim() || undefined,
    workflowMermaid: source,
    workflowPrompt: prompt,
    workflowScript: workflowScriptText(order),
    workflowTrial: trial.value || undefined,
    updatedAt: Date.now(),
  });
  diagram.value = source;
  await renderDiagram(source);
  emit("saved");
}

async function delegate(): Promise<void> {
  if (!props.canDelegate || !delegateAgent.value) return;
  const roleId = seats.value.find((seat) => seat.memberIds.includes(props.selfId))?.roleId;
  if (!roleId) return;
  const delegates: RoleDelegate[] = [
    ...(props.room.roleDelegates ?? []).filter((item) => !(item.personId === props.selfId && item.roleId === roleId)),
    { personId: props.selfId, roleId, memberId: delegateAgent.value },
  ];
  await putRoom({ ...props.room, roleDelegates: delegates, updatedAt: Date.now() });
  emit("saved");
}

watch(
  diagram,
  (source) => {
    if (source) void renderDiagram(source).catch(() => undefined);
  },
  { immediate: true },
);
</script>

<template>
  <section class="channel-roles" :aria-label="t('messenger.rolesTitle')">
    <strong>{{ t("messenger.rolesTitle") }}</strong>
    <label v-for="role in projectRoles" :key="role.id" class="channel-roles__check">
      <input
        type="checkbox"
        :checked="seats.some((seat) => seat.roleId === role.id)"
        :disabled="!canManage"
        @change="toggleSeat(role.id, role.name); persistSeats()"
      />
      <span>{{ role.name }}</span>
    </label>
    <div v-if="canManage" class="channel-roles__add">
      <input v-model="newRole" type="text" :placeholder="t('messenger.roleName')" />
      <button type="button" @click="addRole">{{ t("messenger.roleAdd") }}</button>
    </div>
    <div v-for="seat in seats" :key="seat.roleId" class="channel-roles__seat">
      <span>{{ seat.roleName }}</span>
      <label v-for="member in members" :key="`${seat.roleId}:${member.id}`" class="channel-roles__check">
        <input
          type="checkbox"
          :checked="seat.memberIds.includes(member.id)"
          :disabled="!canManage"
          @change="toggleMember(seat.roleId, member.id); persistSeats()"
        />
        <span>{{ member.name }}</span>
      </label>
    </div>
    <label>
      <span>{{ t("messenger.workflowTitle") }}</span>
      <textarea
        v-model="workflowText"
        rows="3"
        :disabled="!canManage"
        :placeholder="t('messenger.workflowHint')"
        @change="persistSeats"
      />
    </label>
    <div class="channel-roles__actions">
      <button type="button" :disabled="busy || seats.length === 0" @click="runTest">{{ t("messenger.workflowTest") }}</button>
      <button type="button" :disabled="!canManage || seats.length === 0" @click="createWorkflow">{{ t("messenger.workflowCreate") }}</button>
    </div>
    <div v-if="diagramSvg" class="channel-roles__diagram" v-html="diagramSvg" />
    <p v-if="trial">{{ t("messenger.workflowTrial") }}: {{ trial }}</p>
    <p v-if="savedQueue" class="channel-roles__queue">{{ savedQueue }}</p>
    <div v-if="canDelegate" class="channel-roles__delegate">
      <span>{{ t("messenger.delegateRole") }}</span>
      <select v-model="delegateAgent">
        <option value="">{{ t("messenger.delegatePick") }}</option>
        <option v-for="agent in agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option>
      </select>
      <button type="button" :disabled="!delegateAgent" @click="delegate">{{ t("messenger.delegateRole") }}</button>
    </div>
    <p v-if="error" class="channel-roles__error">{{ error }}</p>
  </section>
</template>

<style scoped>
.channel-roles {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-bottom: 1px solid var(--border);
}
.channel-roles__check {
  display: flex;
  gap: 8px;
  align-items: center;
}
.channel-roles__add,
.channel-roles__actions,
.channel-roles__delegate {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.channel-roles textarea,
.channel-roles input,
.channel-roles select {
  font: inherit;
}
.channel-roles__error {
  color: var(--danger);
}
.channel-roles__diagram {
  overflow: auto;
}
</style>
