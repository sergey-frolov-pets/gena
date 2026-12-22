<script setup lang="ts">
/**
 * Выпуск приглашения: тип, цель, срок и лимит устройств.
 * После выпуска показываются код и QR. Ключ провайдера на экран не попадает.
 */
import { computed, ref, watch } from "vue";
import QRCode from "qrcode";
import { issueInvite, type InviteActor } from "@/application/invite-accept";
import type { InviteKind } from "@/domain/messenger/invite";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import type { Agent } from "@/storage/types";
import { useLocale } from "@/i18n";

export interface InviteTarget {
  id: string;
  title: string;
  roles?: { roleId: string; roleName: string }[];
}

const props = defineProps<{
  actor: InviteActor;
  placeId: string;
  channels: InviteTarget[];
  chats: InviteTarget[];
  projects: InviteTarget[];
  agents: Agent[];
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t } = useLocale();
const kind = ref<InviteKind>("person");
const targetId = ref("");
const personName = ref("");
const expires = ref("");
const deviceLimit = ref(0);
const code = ref("");
const qrUrl = ref("");
const error = ref("");
const copied = ref(false);
const busy = ref(false);
const roleId = ref("");
const allowDelegate = ref(false);
const channelRoles = computed(() => props.channels.find((item) => item.id === targetId.value)?.roles ?? []);

const kinds: InviteKind[] = ["person", "model", "agent", "place", "channel", "chat", "project"];

const targetOptions = computed(() => {
  if (kind.value === "channel") return props.channels;
  if (kind.value === "chat") return props.chats;
  if (kind.value === "project") return props.projects;
  if (kind.value === "model" || kind.value === "agent") {
    return props.agents.map((agent) => ({ id: agent.id, title: agent.name }));
  }
  return [];
});

watch(kind, () => {
  targetId.value = "";
  personName.value = "";
  code.value = "";
  qrUrl.value = "";
  error.value = "";
});

function kindLabel(value: InviteKind): string {
  if (value === "person") return t("messenger.inviteKindPerson");
  if (value === "model") return t("messenger.inviteKindModel");
  if (value === "agent") return t("messenger.inviteKindAgent");
  if (value === "place") return t("messenger.inviteKindPlace");
  if (value === "channel") return t("messenger.inviteKindChannel");
  if (value === "chat") return t("messenger.inviteKindChat");
  return t("messenger.inviteKindProject");
}

async function issue(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  copied.value = false;
  try {
    const agent = props.agents.find((item) => item.id === targetId.value);
    const expiresAt = expires.value ? Date.parse(expires.value) : undefined;
    const result = await issueInvite(
      {
        kind: kind.value,
        targetId:
          kind.value === "place"
            ? props.placeId
            : kind.value === "person"
              ? personName.value.trim() || "person"
              : targetId.value,
        placeId: props.placeId,
        createdBy: props.actor.memberId?.trim() || LOCAL_PERSON_ID,
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
        deviceLimit: deviceLimit.value > 0 ? deviceLimit.value : undefined,
        personName: kind.value === "person" ? personName.value : undefined,
        roleId: kind.value === "channel" ? roleId.value || undefined : undefined,
        roleName: kind.value === "channel" ? channelRoles.value.find((role) => role.roleId === roleId.value)?.roleName : undefined,
        allowDelegate: kind.value === "channel" ? allowDelegate.value : undefined,
        contact:
          (kind.value === "model" || kind.value === "agent") && agent
            ? {
                name: agent.name,
                address: agent.address,
                protocol: agent.protocol,
                llmModel: agent.settings.llmModel,
                sealedKey: agent.sealedKey || undefined,
              }
            : undefined,
      },
      props.actor,
      Date.now(),
    );
    if (!result.ok) {
      error.value = t("messenger.inviteForbidden");
      return;
    }
    code.value = result.code;
    try {
      qrUrl.value = await QRCode.toDataURL(result.code, { margin: 1, width: 180 });
    } catch {
      qrUrl.value = "";
    }
  } catch {
    error.value = t("messenger.inviteIncomplete");
  } finally {
    busy.value = false;
  }
}

async function copyCode(): Promise<void> {
  if (!code.value) return;
  try {
    await navigator.clipboard.writeText(code.value);
    copied.value = true;
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <section class="invite-issue" :aria-label="t('messenger.issueInvite')">
    <header class="invite-issue__head">
      <strong>{{ t("messenger.issueInvite") }}</strong>
      <button type="button" class="invite-issue__close" @click="emit('close')">
        {{ t("messenger.inviteCancel") }}
      </button>
    </header>

    <form v-if="!code" class="invite-issue__form" @submit.prevent="issue">
      <label>
        <span>{{ t("messenger.inviteKind") }}</span>
        <select v-model="kind">
          <option v-for="item in kinds" :key="item" :value="item">{{ kindLabel(item) }}</option>
        </select>
      </label>
      <label v-if="kind === 'person'">
        <span>{{ t("messenger.personName") }}</span>
        <input v-model="personName" type="text" :placeholder="t('messenger.personName')" />
      </label>
      <label v-else-if="kind !== 'place'">
        <span>{{ t("messenger.inviteTarget") }}</span>
        <select v-model="targetId">
          <option value="">{{ t("messenger.inviteTarget") }}</option>
          <option v-for="item in targetOptions" :key="item.id" :value="item.id">{{ item.title }}</option>
        </select>
      </label>
      <label v-if="kind === 'channel' && channelRoles.length > 0">
        <span>{{ t("messenger.inviteRole") }}</span>
        <select v-model="roleId">
          <option value="">{{ t("messenger.inviteRole") }}</option>
          <option v-for="role in channelRoles" :key="role.roleId" :value="role.roleId">{{ role.roleName }}</option>
        </select>
      </label>
      <label v-if="kind === 'channel'" class="invite-issue__check">
        <input v-model="allowDelegate" type="checkbox" />
        <span>{{ t("messenger.inviteDelegate") }}</span>
      </label>
      <label>
        <span>{{ t("messenger.inviteExpires") }}</span>
        <input v-model="expires" type="datetime-local" />
      </label>
      <label>
        <span>{{ t("messenger.inviteDevices") }}</span>
        <input v-model.number="deviceLimit" type="number" min="0" />
      </label>
      <button type="submit" :disabled="busy">{{ t("messenger.inviteIssue") }}</button>
    </form>

    <div v-else class="invite-issue__result">
      <p class="invite-issue__code">{{ code }}</p>
      <img v-if="qrUrl" class="invite-issue__qr" :src="qrUrl" :alt="t('messenger.inviteQr')" />
      <button type="button" @click="copyCode">
        {{ copied ? t("messenger.inviteCopied") : t("messenger.inviteCopy") }}
      </button>
    </div>

    <p v-if="error" class="invite-issue__error">{{ error }}</p>
  </section>
</template>

<style scoped>
.invite-issue {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  background: var(--panel);
}
.invite-issue__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.invite-issue__close {
  border: 1px solid var(--border);
  background: var(--panel-2);
  padding: 4px 10px;
  border-radius: 8px;
  font-size: 13px;
}
.invite-issue__form button,
.invite-issue__result button {
  align-self: flex-start;
  border: 1px solid var(--border);
  background: var(--panel-2);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 13px;
}
.invite-issue__form,
.invite-issue__result {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.invite-issue__form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.invite-issue__code {
  margin: 0;
  word-break: break-all;
}
.invite-issue__qr {
  width: 180px;
  height: 180px;
  background: #fff;
}
.invite-issue__error {
  margin: 0;
  color: var(--muted);
}
</style>
