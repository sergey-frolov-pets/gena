/**
 * Содержимое композера как реплика: забрать всё из поля и вернуть, если не ушло.
 *
 * Текст, вложения, формы вхождений и чипы контекста уходят вместе, поэтому и
 * снимаются в одном месте. Чисто экранные последствия (высота поля, сохранённый
 * черновик, док на телефоне) остаются во вью — о них сообщает `onTaken`.
 */
import type { Ref } from "vue";
import type { PreparedDocument } from "@/domain/documents";
import type { PreparedImage } from "@/domain/images";
import type { ContextChip } from "@/lib/context/context-bridge";
import { formsOf, type FormStore } from "@/lib/tokens/forms";
import { normalizeTokenForms } from "@/domain/token/format";
import type { ChatSendState, ComposerPayload } from "@/views/chat/useChatSend";

export interface ComposerPayloadDeps {
  draft: Ref<string>;
  pendingImages: Ref<PreparedImage[]>;
  pendingDocs: Ref<PreparedDocument[]>;
  contextChips: Ref<ContextChip[]>;
  contextStates: ChatSendState["contextStates"];
  tokenForms: FormStore;
  activeSessionId: Ref<string | null>;
  clearPending: () => void;
  /** Поле опустело: сбросить высоту, проверку и сохранённый черновик. */
  onTaken: () => void;
  /** Положить в поле текст с токенами и формы его вхождений. */
  showTokenText: (text: string, forms: readonly string[]) => void;
  /** Сохранённый черновик диалога, который сейчас не открыт. */
  readDraft: (sessionId: string | null) => string;
  writeDraft: (sessionId: string | null, text: string) => void;
}

/** Возвращённый текст идёт первым: его набрали раньше. */
function joinDraft(returned: string, current: string): string {
  return current.trim() ? `${returned}\n${current}` : returned;
}

export function useComposerPayload(deps: ComposerPayloadDeps) {
  const { draft, pendingImages, pendingDocs, contextChips, contextStates, tokenForms, activeSessionId } = deps;

  /** Забрать содержимое композера в полезную нагрузку (поле очищается). */
  function takeComposer(): ComposerPayload | null {
    // В историю и очередь — канон ⟦…⟧, не [[…]]/{{…}}.
    const text = normalizeTokenForms(draft.value).trim();
    const images = pendingImages.value;
    const docs = pendingDocs.value;
    if (!text && images.length === 0 && docs.length === 0) return null;
    // Формы снимаем до очистки поля: номера вхождений считаются по этому тексту.
    const forms = formsOf(tokenForms, text);
    draft.value = "";
    deps.clearPending();
    // Чипы уходят вместе с репликой: в историю они не пишутся.
    const context = contextChips.value;
    contextChips.value = [];
    contextStates.value = {};
    deps.onTaken();
    return { text, images, docs, forms, context };
  }

  /**
   * Вернуть в композер то, что не ушло. Набранное за это время не стираем,
   * а если открыт уже другой диалог — текст ложится в черновик своего.
   */
  function restoreComposer(payload: ComposerPayload, sessionId: string | null): void {
    pendingImages.value = [...payload.images, ...pendingImages.value];
    pendingDocs.value = [...payload.docs, ...pendingDocs.value];
    contextChips.value = [...(payload.context ?? []), ...contextChips.value];
    if (!payload.text) return;
    if (sessionId !== activeSessionId.value) {
      deps.writeDraft(sessionId, joinDraft(payload.text, deps.readDraft(sessionId)));
      return;
    }
    const forms = [...(payload.forms ?? []), ...formsOf(tokenForms, draft.value)];
    deps.showTokenText(joinDraft(payload.text, draft.value), forms);
  }

  return { takeComposer, restoreComposer };
}
