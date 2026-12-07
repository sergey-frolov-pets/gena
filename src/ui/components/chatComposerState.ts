import type { ComputedRef, Ref } from "vue";
import type { Agent } from "@/domain/agent";
import type { HighlightSegment } from "@/lib/tokens/highlight";
import type { Session } from "@/domain/session";

/** Подсказка токенизации над полем ввода. */
export interface ComposerFieldPick {
  name: string;
  text: string;
  tokenized: boolean;
}

/**
 * Что `<ChatComposer>` берёт из провайдера ChatView.
 *
 * Контракт объявлен на стороне потребителя (здесь), а не в ChatView:
 * компонент сам знает, что ему нужно, ChatView — только отдаёт.
 */
export interface ChatComposerState {
  composerPanelRef: Ref<unknown>;
  composerFieldRef: Ref<unknown>;
  activeSession: ComputedRef<Session | undefined>;
  agentId: ComputedRef<string>;
  agents: ComputedRef<Agent[]>;
  isTokenSession: (session: Session | undefined) => boolean;
  busy: ComputedRef<boolean>;
  canSend: ComputedRef<boolean>;
  composerField: Ref<string>;
  composerPlaceholder: ComputedRef<string>;
  composerDisabled: ComputedRef<boolean>;
  composerLayout: ComputedRef<string>;
  composerTall: ComputedRef<boolean>;
  composerCollapsible: ComputedRef<boolean>;
  highlightParts: ComputedRef<HighlightSegment[]>;
  marksScroll: ComputedRef<{ left: number; top: number }>;
  marksGutter: ComputedRef<number>;
  compact: ComputedRef<boolean>;
  dictationAvailable: ComputedRef<boolean>;
  dictationListening: ComputedRef<boolean>;
  agentMenuOpen: ComputedRef<boolean>;
  quickReplies: ComputedRef<unknown[]>;
  quickOpen: ComputedRef<boolean>;
  contextPickerOpen: ComputedRef<boolean>;
  contextChips: ComputedRef<unknown[]>;
  fieldPick: Ref<ComposerFieldPick | null>;
  fieldPickEl: Ref<HTMLElement | null>;
  fieldPickAnchor: Ref<{ left: number; top: number; below?: boolean } | null>;
  fieldSpellings: ComputedRef<string[]>;
  applyFieldPick: (kind: "token") => void;
  applyFieldSpelling: (spelling: string) => void;
  closeFieldPick: () => void;
  otherFieldPick: () => void;
  guardBlur: () => void;
  clearComposer: () => void;
  pickImages: () => void;
  openContextPicker: () => void;
  toggleAgentMenu: () => void;
  chooseAgent: (id: string) => void;
  collapseComposer: () => void;
  onDictateToggle: () => void;
  toggleQuick: () => void;
  stop: () => void;
  send: () => void;
  onComposerGripDown: (event: PointerEvent) => void;
  resetComposerHeight: () => void;
  onComposerInput: () => void;
  onComposerKey: (event: KeyboardEvent) => void;
  onComposerPointerDown: (event: PointerEvent) => void;
  onComposerSelect: () => void;
  onComposerPointerUp: (event: PointerEvent | TouchEvent) => void;
  onComposerRelease: () => void;
  onComposerSelectSoon: () => void;
  onPaste: (event: ClipboardEvent) => void;
  onComposerScroll: () => void;
  t: (key: string, params?: Record<string, unknown>) => string;
}
