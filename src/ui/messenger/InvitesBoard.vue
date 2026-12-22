<script setup lang="ts">
/**
 * Доска приглашений: принятые и выданные, подробности и отзыв.
 * Открывается из меню шапки приложения.
 */
import { computed, onMounted, ref } from "vue";
import { canRevokeInvite, revokeInvite } from "@/application/invite-accept";
import type { Invite } from "@/domain/messenger/invite";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import type { Membership } from "@/domain/messenger/member";
import { listInvites } from "@/storage/db";
import { useLocale } from "@/i18n";

const props = defineProps<{
  actor: Pick<Membership, "memberKind" | "status" | "canAddOwnModel"> & { memberId?: string };
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t } = useLocale();
const invites = ref<Invite[]>([]);
const openId = ref("");
const selfId = computed(() => props.actor.memberId?.trim() || LOCAL_PERSON_ID);

const accepted = computed(() =>
  invites.value.filter((invite) => (invite.accepted ?? []).some((item) => item.memberId === selfId.value)),
);
const issued = computed(() =>
  invites.value.filter((invite) => invite.createdBy === selfId.value || canRevokeInvite(invite, props.actor)),
);

async function reload(): Promise<void> {
  invites.value = await listInvites();
}

function kindLabel(invite: Invite): string {
  if (invite.kind === "person") return t("messenger.inviteKindPerson");
  if (invite.kind === "model") return t("messenger.inviteKindModel");
  if (invite.kind === "agent") return t("messenger.inviteKindAgent");
  if (invite.kind === "place") return t("messenger.inviteKindPlace");
  if (invite.kind === "channel") return t("messenger.inviteKindChannel");
  if (invite.kind === "chat") return t("messenger.inviteKindChat");
  return t("messenger.inviteKindProject");
}

function titleOf(invite: Invite): string {
  return invite.personName || invite.contact?.name || invite.roleName || invite.targetId;
}

async function revoke(invite: Invite): Promise<void> {
  const ok = await revokeInvite(invite.id, props.actor);
  if (ok) await reload();
}

onMounted(() => {
  void reload();
});
</script>

<template>
  <section class="invites-board" role="dialog" :aria-label="t('messenger.invitesTitle')">
    <header class="invites-board__head">
      <strong>{{ t("messenger.invitesTitle") }}</strong>
      <button type="button" @click="emit('close')">{{ t("messenger.inviteCancel") }}</button>
    </header>

    <h3>{{ t("messenger.invitesAccepted") }}</h3>
    <p v-if="accepted.length === 0" class="invites-board__empty">{{ t("messenger.invitesEmptyAccepted") }}</p>
    <article v-for="invite in accepted" :key="`in:${invite.id}`" class="invites-board__card">
      <button type="button" class="invites-board__title" @click="openId = openId === invite.id ? '' : invite.id">
        {{ kindLabel(invite) }} · {{ titleOf(invite) }}
      </button>
      <div v-if="openId === invite.id" class="invites-board__details">
        <p>{{ t("messenger.invitePlace") }}: {{ invite.placeId }}</p>
        <p v-if="invite.roleName">{{ t("messenger.inviteRole") }}: {{ invite.roleName }}</p>
        <p>{{ invite.revoked ? t("messenger.inviteRevoked") : t("messenger.inviteDetails") }}</p>
      </div>
    </article>

    <h3>{{ t("messenger.invitesIssued") }}</h3>
    <p v-if="issued.length === 0" class="invites-board__empty">{{ t("messenger.invitesEmptyIssued") }}</p>
    <article v-for="invite in issued" :key="`out:${invite.id}`" class="invites-board__card">
      <button type="button" class="invites-board__title" @click="openId = openId === invite.id ? '' : invite.id">
        {{ kindLabel(invite) }} · {{ titleOf(invite) }}
      </button>
      <div v-if="openId === invite.id" class="invites-board__details">
        <p>{{ t("messenger.invitePlace") }}: {{ invite.placeId }}</p>
        <p v-if="invite.roleName">{{ t("messenger.inviteRole") }}: {{ invite.roleName }}</p>
        <p v-if="invite.allowDelegate">{{ t("messenger.inviteDelegate") }}</p>
        <p>
          {{ t("messenger.inviteAcceptedBy") }}:
          {{
            (invite.accepted ?? []).map((item) => item.name).join(", ") || t("messenger.inviteNoAcceptors")
          }}
        </p>
        <p v-if="invite.revoked">{{ t("messenger.inviteRevoked") }}</p>
        <button
          v-else-if="canRevokeInvite(invite, actor)"
          type="button"
          @click="revoke(invite)"
        >
          {{ t("messenger.inviteRevoke") }}
        </button>
      </div>
    </article>
  </section>
</template>

<style scoped>
.invites-board {
  position: fixed;
  inset: 12vh 12px auto;
  z-index: 40;
  max-width: 420px;
  margin: 0 auto;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--panel);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  max-height: 76vh;
  overflow: auto;
}
.invites-board__head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  align-items: center;
}
.invites-board h3 {
  margin: 12px 0 6px;
  font-size: 13px;
}
.invites-board__empty,
.invites-board__details {
  color: var(--muted);
  font-size: 13px;
}
.invites-board__card {
  margin-bottom: 6px;
}
.invites-board__title {
  width: 100%;
  text-align: start;
  border: 0;
  background: transparent;
  color: inherit;
  padding: 6px 0;
  font: inherit;
}
.invites-board button {
  font: inherit;
}
</style>
