/**
 * Подсказка @ в композере комнаты.
 *
 * Список строится только из участников этой комнаты. Выбор подставляет имя.
 */
import { computed, ref, type Ref } from "vue";
import {
  applyMention,
  mentionChoices,
  mentionQuery,
  type MentionTarget,
} from "@/domain/messenger/mentions";

export function useRoomMentions(draft: Ref<string>, targets: Ref<MentionTarget[]>) {
  const mentionOpen = ref(false);
  const mentionIndex = ref(0);
  const mentionCursor = ref(0);

  const mentionItems = computed(() => {
    const found = mentionQuery(draft.value, mentionCursor.value);
    if (!found) return [];
    return mentionChoices(found.query, targets.value);
  });

  function syncMention(cursor: number): void {
    mentionCursor.value = cursor;
    const found = mentionQuery(draft.value, cursor);
    mentionOpen.value = Boolean(found && mentionChoices(found.query, targets.value).length > 0);
    if (mentionIndex.value >= mentionItems.value.length) mentionIndex.value = 0;
  }

  function closeMention(): void {
    mentionOpen.value = false;
  }

  function chooseMention(target: MentionTarget): string {
    const cursor = mentionQuery(draft.value, mentionCursor.value)
      ? mentionCursor.value
      : draft.value.length;
    const next = applyMention(draft.value, cursor, target.name);
    draft.value = next.text;
    mentionCursor.value = next.cursor;
    mentionOpen.value = false;
    return next.text;
  }

  return {
    mentionOpen,
    mentionIndex,
    mentionItems,
    syncMention,
    closeMention,
    chooseMention,
  };
}
