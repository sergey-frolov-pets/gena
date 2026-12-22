<script setup lang="ts">
/**
 * Принятие приглашения: сначала код, затем карточка «что откроется».
 * Запечатанный ключ на карточке не показывается.
 */
import { ref } from "vue";
import { acceptInviteCode, previewInviteCode, type InviteActor } from "@/application/invite-accept";
import type { InviteKind, InvitePreview, InviteReject } from "@/domain/messenger/invite";
import { useLocale } from "@/i18n";

const props = defineProps<{
  actor: InviteActor;
  acceptorName?: string;
  placeTitle: (placeId: string) => string;
}>();

const emit = defineEmits<{
  accepted: [contactId: string];
  close: [];
}>();

const { t } = useLocale();
const code = ref("");
const preview = ref<InvitePreview | null>(null);
const error = ref("");
const busy = ref(false);

function kindLabel(kind: InviteKind): string {
  if (kind === "person") return t("messenger.inviteKindPerson");
  if (kind === "model") return t("messenger.inviteKindModel");
  if (kind === "agent") return t("messenger.inviteKindAgent");
  if (kind === "place") return t("messenger.inviteKindPlace");
  if (kind === "channel") return t("messenger.inviteKindChannel");
  if (kind === "chat") return t("messenger.inviteKindChat");
  return t("messenger.inviteKindProject");
}

function rejectLabel(reason: InviteReject | "unknown" | undefined): string {
  if (reason === "closed") return t("messenger.inviteClosed");
  if (reason === "forbidden") return t("messenger.inviteForbidden");
  if (reason === "exhausted") return t("messenger.inviteExhausted");
  if (reason === "incomplete") return t("messenger.inviteIncomplete");
  return t("messenger.inviteUnknown");
}

function expiryLabel(previewValue: InvitePreview): string {
  if (previewValue.expiresAt == null) return t("messenger.inviteNoExpiry");
  return new Date(previewValue.expiresAt).toLocaleString();
}

function devicesLabel(previewValue: InvitePreview): string {
  if (previewValue.deviceLimit == null) return t("messenger.inviteNoDeviceLimit");
  return t("messenger.inviteDevicesValue", {
    used: previewValue.usedDevices,
    limit: previewValue.deviceLimit,
  });
}

async function showPreview(): Promise<void> {
  error.value = "";
  preview.value = null;
  const next = await previewInviteCode(code.value, Date.now());
  if (!next) {
    error.value = t("messenger.inviteUnknown");
    return;
  }
  preview.value = next;
}

async function accept(): Promise<void> {
  if (!preview.value || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await acceptInviteCode(code.value, { ...props.actor, name: props.acceptorName }, Date.now());
    if (!result.ok || !result.contactId) {
      error.value = rejectLabel(result.reason);
      if (result.preview) preview.value = result.preview;
      return;
    }
    emit("accepted", result.contactId);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="invite" :aria-label="t('messenger.acceptInvite')">
    <header class="invite__head">
      <strong>{{ t("messenger.acceptInvite") }}</strong>
      <button type="button" class="invite__close" @click="emit('close')">
        {{ t("messenger.inviteCancel") }}
      </button>
    </header>

    <form class="invite__form" @submit.prevent="showPreview">
      <label>
        <span>{{ t("messenger.inviteCode") }}</span>
        <input v-model="code" type="text" autocomplete="off" :placeholder="t('messenger.inviteCode')" />
      </label>
      <button type="submit">{{ t("messenger.inviteShow") }}</button>
    </form>

    <div v-if="preview" class="invite__card">
      <p class="invite__title">{{ t("messenger.inviteWhatOpens") }}</p>
      <p>{{ kindLabel(preview.kind) }}</p>
      <p>{{ t("messenger.inviteContact") }}: {{ preview.contactName || "—" }}</p>
      <p>{{ t("messenger.invitePlace") }}: {{ placeTitle(preview.placeId) }}</p>
      <p>{{ t("messenger.inviteExpires") }}: {{ expiryLabel(preview) }}</p>
      <p>{{ t("messenger.inviteDevices") }}: {{ devicesLabel(preview) }}</p>
      <p>
        {{ t("messenger.inviteSealedKey") }}:
        {{ preview.hasSealedKey ? t("messenger.inviteSealedYes") : t("messenger.inviteSealedNo") }}
      </p>
      <button type="button" :disabled="busy || !preview.open" @click="accept">
        {{ t("messenger.inviteAccept") }}
      </button>
    </div>

    <p v-if="error" class="invite__error">{{ error }}</p>
  </section>
</template>

<style scoped>
.invite {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  background: var(--panel);
}
.invite__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.invite__close {
  border: 1px solid var(--border);
  background: var(--panel-2);
  padding: 4px 10px;
  border-radius: 8px;
  font-size: 13px;
}
.invite__form button,
.invite__card button {
  align-self: flex-start;
  border: 1px solid var(--border);
  background: var(--panel-2);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 13px;
}
.invite__form,
.invite__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.invite__form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.invite__title {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}
.invite__card p,
.invite__error {
  margin: 0;
}
.invite__error {
  color: var(--muted);
}
</style>
