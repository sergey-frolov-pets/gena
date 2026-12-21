import type { Ref } from "vue";
import type { Agent } from "@/domain/agent";
import type { HighlightSegment } from "@/lib/tokens/highlight";
import type { Session } from "@/domain/session";
import type { FieldPick } from "@/lib/tokens/field-pick";
import type { TranslateFn } from "@/i18n/types";

/**
 * Только чтение: подходит и `ref`, и `computed`.
 *
 * Контракт описывает, что потребитель видит, а не как провайдер это завёл:
 * часть значений в ChatView — обычные `ref`, часть — `computed`. Раньше здесь
 * стоял `ComputedRef`, и `satisfies ChatComposerState` падал на первых же
 * девяти полях — то есть до этой правки контракт не проверялся вообще.
 * Писать в эти значения потребителю нечего (`composerField` — исключение).
 */
type ReadonlyRef<T> = Readonly<Ref<T>>;

/**
 * Подсказка токенизации над полем ввода — подмножество `FieldPick`.
 *
 * Композеру нужны подпись, текст и признак готового токена; диапазон и
 * значение остаются у `ChatView`. Ссылка на исходный тип, а не копия:
 * разойдутся поля — поймает компилятор.
 */
export type ComposerFieldPick = Pick<FieldPick, "name" | "text" | "tokenized">;

/**
 * Что `<ChatComposer>` берёт из провайдера ChatView.
 *
 * Контракт объявлен на стороне потребителя (здесь), а не в ChatView:
 * компонент сам знает, что ему нужно, ChatView — только отдаёт.
 */
export interface ChatComposerState {
  composerPanelRef: Ref<{ boxEl: HTMLElement | null } | null>;
  composerFieldRef: Ref<{ el: HTMLTextAreaElement | null } | null>;
  activeSession: ReadonlyRef<Session | undefined>;
  agentId: ReadonlyRef<string>;
  agents: ReadonlyRef<Agent[]>;
  isTokenSession: (session: Session | undefined) => boolean;
  busy: ReadonlyRef<boolean>;
  canSend: ReadonlyRef<boolean>;
  composerField: Ref<string>;
  composerPlaceholder: ReadonlyRef<string>;
  composerDisabled: ReadonlyRef<boolean>;
  composerLayout: ReadonlyRef<string>;
  composerTall: ReadonlyRef<boolean>;
  composerCollapsible: ReadonlyRef<boolean>;
  highlightParts: ReadonlyRef<HighlightSegment[]>;
  marksScroll: ReadonlyRef<{ left: number; top: number }>;
  marksGutter: ReadonlyRef<number>;
  compact: ReadonlyRef<boolean>;
  dictationAvailable: ReadonlyRef<boolean>;
  dictationListening: ReadonlyRef<boolean>;
  agentMenuOpen: ReadonlyRef<boolean>;
  quickReplies: ReadonlyRef<unknown[]>;
  quickOpen: ReadonlyRef<boolean>;
  contextPickerOpen: ReadonlyRef<boolean>;
  contextChips: ReadonlyRef<unknown[]>;
  fieldPick: Ref<ComposerFieldPick | null>;
  fieldPickEl: Ref<HTMLElement | null>;
  fieldPickAnchor: Ref<{ left: number; top: number; below?: boolean } | null>;
  fieldSpellings: ReadonlyRef<string[]>;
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
  onComposerCollapse: () => void;
  onDictateToggle: () => void;
  toggleQuick: () => void;
  stop: () => void;
  send: () => void;
  mentionOpen: ReadonlyRef<boolean>;
  mentionItems: ReadonlyRef<{ id: string; name: string; kind: string }[]>;
  mentionIndex: ReadonlyRef<number>;
  chooseMentionTarget: (id: string) => void;
  onComposerInput: (event: Event) => void;
  onComposerKey: (event: KeyboardEvent) => void;
  onComposerPointerDown: (event: PointerEvent) => void;
  onComposerSelect: () => void;
  onComposerPointerUp: (event: PointerEvent | TouchEvent) => void;
  onComposerRelease: () => void;
  onComposerSelectSoon: () => void;
  onPaste: (event: ClipboardEvent) => void;
  onComposerScroll: () => void;
  t: TranslateFn;
}
