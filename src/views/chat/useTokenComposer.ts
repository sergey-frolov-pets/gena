/**
 * Поле ввода в режиме токенов: черновик, каретка и вставка `⟦имя⟧`.
 *
 * Здесь всё, что происходит между человеком и полем: ввод перекодируется в
 * черновик (там текст всегда в токенах), каретка переводится туда и обратно,
 * вставка из панели кладёт канон в позицию курсора. Что делать с выделением,
 * решает `ChatView` — этот модуль только про текст и позицию.
 *
 * Зависимости приходят геттерами: поле, `composerField` и ширина панели
 * объявлены в `ChatView` ниже, и прямая ссылка на них поймала бы TDZ.
 */
import { nextTick } from "vue";
import { formatToken } from "@/domain/token/format";
import { insertTokenAt } from "@/domain/token/insert";
import { applyTokenPick, findTokenTrigger, type TokenTrigger } from "@/domain/token/trigger";
import type { TokenEntry } from "@/lib/tokens/registry";
import { draftText, toDraftCaret, visibleOffsetForDraft } from "@/lib/tokens/display";
import {
  applyForms,
  formLookup,
  shiftForms,
  tokenIndexAt,
  type FormStore,
} from "@/lib/tokens/forms";

export interface TokenComposerDeps {
  /** Черновик: текст в токенах, на диске и в запросе. */
  draft: () => string;
  /** Поле ввода и его каретка. */
  composerEl: () => HTMLTextAreaElement | null;
  /** Что сейчас показано в поле: при наборе это ещё не черновик. */
  composerField: () => string;
  /** Поле показывает значения, а не токены. */
  displayValues: () => boolean;
  /** Значения этого диалога: только они превращаются в токены при наборе. */
  entries: () => readonly TokenEntry[];
  /** Запомненные написания вхождений: по ним считается длина видимого текста. */
  tokenForms: () => FormStore;
  /** Значение по имени токена — для перекодировки каретки. */
  tokenLookup: (name: string) => string | undefined;
  /** Подсказка `⟦…`, найденная по тексту слева от каретки. */
  tokenTrigger: () => TokenTrigger | null;
  /** Панель вставки: после вставки закрывается. */
  tokenPickOpen: () => boolean;
  /** Черновик заменён программно (вставка из панели). */
  setDraft: (text: string) => void;
  /** Черновик пришёл из поля: наблюдатель не должен переписывать поле. */
  setDraftFromField: (text: string) => void;
  setTokenTrigger: (trigger: TokenTrigger | null) => void;
  setTokenPickOpen: (open: boolean) => void;
  /** Узкий экран: поле раскрыто по тапу. */
  compact: () => boolean;
  composerOpen: () => boolean;
  openComposer: () => void;
  /** Плашка выделения уже показана. */
  hasSelection: () => boolean;
  /** В поле что-то выделено прямо сейчас. */
  hasComposerSelection: () => boolean;
  /** Пересчитать выделение не сразу: ввод и выделение идут одним жестом. */
  onComposerSelectSoon: () => void;
  /** Справочник нужен для подсказки — подгружаем лениво. */
  ensureTokens: () => Promise<void>;
}

export function useTokenComposer(deps: TokenComposerDeps) {
  /** Смещение в видимом тексте поля → смещение в черновике (там всегда токены). */
  function toDraftOffset(visible: string, offset: number): number {
    return toDraftCaret(visible, offset, deps.displayValues(), deps.entries());
  }

  /** Смещение в черновике → смещение в видимом тексте поля. */
  function toVisibleOffset(tokenText: string, offset: number): number {
    if (!deps.displayValues()) return offset;
    // Каретка по показанной форме, а не по канону справочника: канон длиннее
    // формы, и каретка уезжает на текст следующей строки.
    return visibleOffsetForDraft(
      tokenText,
      offset,
      true,
      formLookup(deps.tokenForms()),
      deps.tokenLookup,
    );
  }

  /** Поставить каретку в поле по смещению в черновике и вернуть ему фокус. */
  function focusCaret(caret: number): void {
    void nextTick(() => {
      const area = deps.composerEl();
      if (!area) return;
      const pos = toVisibleOffset(deps.draft(), caret);
      area.focus();
      area.setSelectionRange(pos, pos);
    });
  }

  /** Вставить канон `⟦имя⟧` в позицию курсора и вернуть фокус в поле. */
  function insertTokenName(name: string): void {
    const area = deps.composerEl();
    const caret =
      area && area.selectionStart !== null
        ? toDraftOffset(area.value, area.selectionStart)
        : deps.draft().length;
    const trigger = deps.tokenTrigger();
    const result = trigger
      ? applyTokenPick(deps.draft(), caret, name, trigger)
      : insertTokenAt(deps.draft(), caret, name);
    // Ручной ⟦имя⟧ встал в середину текста: одноимённые справа стали на номер
    // дальше, их запомненные формы тоже переезжают.
    const tokenLength = formatToken(name).length;
    shiftForms(
      deps.tokenForms(),
      name,
      tokenIndexAt(result.text, name, Math.max(0, result.caret - tokenLength)),
    );
    deps.setDraft(result.text);
    deps.setTokenTrigger(null);
    deps.setTokenPickOpen(false);
    if (deps.compact() && !deps.composerOpen()) deps.openComposer();
    focusCaret(result.caret);
  }

  /** Ввод в поле: в токены превращаются только значения этого диалога и общие. */
  function onComposerInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement | null;
    const typed = deps.composerField() || el?.value || "";
    const visibleCaret = el && el.selectionStart !== null ? el.selectionStart : typed.length;
    // Черновик = токены. Поле при этом не переписываем: всё, что набрал
    // человек, остаётся как есть, каретка никуда не прыгает. Исходные формы,
    // которые поле показало значениями, запоминаем: переключение на токены и
    // обратно не должно «переодевать» набранное в канон справочника.
    const typedHits: Array<{ name: string; form: string }> = [];
    const nextDraft = draftText(
      typed,
      deps.displayValues(),
      (hit) => typedHits.push(hit),
      deps.entries(),
    );
    if (typedHits.length > 0) applyForms(deps.tokenForms(), nextDraft, typedHits);
    if (nextDraft !== deps.draft()) deps.setDraftFromField(nextDraft);
    const caret = toDraftOffset(typed, visibleCaret);
    deps.setTokenTrigger(findTokenTrigger(deps.draft(), caret));
    if (deps.tokenTrigger()) void deps.ensureTokens();
    // Выделение пересчитываем ПОСЛЕ того, как черновик обновился: плашка живёт
    // на смещениях в черновике, и пересчёт по прежнему тексту сдвигал её.
    // Раньше здесь стоял clearSelection() — на телефоне ввод и выделение идут
    // вместе (двойной тап, «выделить всё», правка), и плашка не появлялась.
    if (deps.hasSelection() || deps.hasComposerSelection()) deps.onComposerSelectSoon();
  }

  return { toDraftOffset, toVisibleOffset, insertTokenName, onComposerInput };
}
