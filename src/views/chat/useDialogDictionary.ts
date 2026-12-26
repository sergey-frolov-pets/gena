/**
 * Справочник глазами диалога: какие токены этот разговор вправе видеть,
 * какие имена подсказывать и что считать «своим» в защищённом режиме.
 *
 * Всё, что зависит от открытого диалога, собрано здесь: сессионные записи,
 * отложенные токены пустого диалога, псевдонимы «имя только здесь» и связи,
 * которые держат защиту. Зависимости приходят геттерами — так модуль не зависит
 * от порядка объявлений в `ChatView`.
 */
import { computed, ref } from "vue";
import { isValidTokenName, parseTokens, tokenNameKey } from "@/domain/token/format";
import { loadNameBases, suggestBaseNames } from "@/domain/token/name-bases";
import { aliasByName, upsertAlias, type DialogAlias } from "@/domain/token/dialog-alias";
import { tokenInSession, tokenIsCommon, type TokenEntry } from "@/lib/tokens/registry";
import type { Message } from "@/domain/message";
import type { Session } from "@/domain/session";

export interface DialogDictionaryDeps {
  sessionId: () => string | null;
  sessions: () => Session[];
  messages: () => Message[];
  draft: () => string;
  /** Все записи справочника, без фильтра по диалогу. */
  entries: () => TokenEntry[];
  /** Имена всех записей — для нумерации основ. */
  allNames: () => string[];
  tokenEntryByName: (name: string) => TokenEntry | undefined;
  setSessionTokenAlias: (sessionId: string, name: string, source: string) => Promise<void>;
  /** Сообщить об ошибке текстом: дубль имени и подобное. */
  setError: (text: string) => void;
  /** Текст по ключу перевода. */
  t: (key: string) => string;
}

export function useDialogDictionary(deps: DialogDictionaryDeps) {
  /**
   * Токены, созданные на ещё не сохранённом диалоге. После первой отправки
   * привязываются к новой сессии и больше не светятся в чужих.
   */
  const pendingSessionTokenIds = ref<string[]>([]);

  /** Привязка нового токена: к открытому диалогу либо пометка «общий». */
  function scopeForNewToken(shared: boolean): { sessionId?: string; shared: boolean } {
    const sessionId = deps.sessionId() ?? undefined;
    return sessionId ? { sessionId, shared } : { shared };
  }

  /** Токен с пустого диалога держим, пока диалог не сохранится. */
  function noteSessionToken(entry: TokenEntry): void {
    if (entry.shared || entry.sessionId || deps.sessionId()) return;
    if (pendingSessionTokenIds.value.includes(entry.id)) return;
    pendingSessionTokenIds.value = [...pendingSessionTokenIds.value, entry.id];
  }

  /** Токены, которые уже стоят в этом диалоге: ими можно закрыть другое слово. */
  const dialogTokenNames = computed(() => {
    const id = deps.sessionId();
    const chunks = deps
      .messages()
      .filter((item) => item.sessionId === id)
      .map((item) => item.content);
    chunks.push(deps.draft());
    const seen = new Set<string>();
    const names: string[] = [];
    for (const chunk of chunks) {
      for (const token of parseTokens(chunk)) {
        const key = token.name.toLocaleLowerCase();
        if (!token.name || seen.has(key)) continue;
        seen.add(key);
        names.push(token.name);
      }
    }
    return names;
  });

  /**
   * Что предложить в плашке: записи справочника как есть и основы
   * («имя», «компания») со следующим свободным номером. Одинаковые имена
   * не повторяются. Случайные токены из текста, которых нет ни там, ни там,
   * не предлагаются.
   */
  const nameSuggestions = computed(() => {
    // Предлагаем имена этого диалога и общие: чужой справочник не подсказываем.
    // Основы («имя», «компания») модель добавляет свои; нумерация идёт по всему
    // справочнику, потому что имя токена уникально без учёта диалога.
    const own = sessionEntries.value.map((entry) => entry.name);
    const numbered = suggestBaseNames(loadNameBases(), [
      ...deps.allNames(),
      ...dialogTokenNames.value,
    ]);
    const seen = new Set<string>();
    const result: string[] = [];
    for (const name of [...own, ...numbered]) {
      const key = name.toLocaleLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      result.push(name);
    }
    return result;
  });

  /**
   * Подсказки двумя группами, как было раньше: сначала записи справочника
   * (сплошная рамка), потом имена, которые уже встречаются в этом диалоге
   * (пунктир). Имя, попавшее в обе группы, показываем только в справочнике.
   */
  const nameSuggestionGroups = computed(() => {
    const dictionary: string[] = [];
    const known = new Set<string>();
    for (const name of nameSuggestions.value) {
      known.add(name.toLocaleLowerCase());
      dictionary.push(name);
    }
    const dialog: string[] = [];
    for (const name of dialogTokenNames.value) {
      const key = name.toLocaleLowerCase();
      if (!name || known.has(key)) continue;
      known.add(key);
      dialog.push(name);
    }
    return { dictionary, dialog };
  });

  /** Имена, заданные только в этом диалоге: справочник их не знает. */
  const pendingAliases = ref<DialogAlias[]>([]);

  const dialogAliases = computed<DialogAlias[]>(() => {
    const session = deps.sessions().find((item) => item.id === deps.sessionId());
    return session?.tokenAliases ?? pendingAliases.value;
  });

  /**
   * Значения, которые этот диалог имеет право показывать и подсвечивать:
   * свои токены, общие и токены ещё не сохранённого диалога.
   */
  const sessionEntries = computed(() => {
    const sessionId = deps.sessionId();
    const pending = new Set(pendingSessionTokenIds.value);
    return deps.entries().filter((entry) => {
      if (tokenInSession(entry, sessionId)) return true;
      return sessionId === null && pending.has(entry.id);
    });
  });

  /**
   * Имена, которыми этот диалог вправе подсказывать: свои, общие и ещё не
   * привязанные. Чужой справочник в панель вставки и в подсказки не попадает.
   */
  const visibleTokenNames = computed(() =>
    sessionEntries.value.map((entry) => entry.name).sort((a, b) => a.localeCompare(b, "ru")),
  );

  /** Имена записей, созданных автоскрытием: в подсветке у них свой цвет. */
  const autoTokenNames = computed(() => {
    const names = new Set<string>();
    for (const entry of sessionEntries.value) {
      if (entry.source === "auto") names.add(tokenNameKey(entry.name));
    }
    return names;
  });

  /** Токен поставлен программой, а не человеком. */
  function isAutoToken(name: string): boolean {
    return autoTokenNames.value.has(tokenNameKey(name));
  }

  /** Имена общих записей: в подсветке у них свой цвет. */
  const sharedTokenNames = computed(() => {
    const names = new Set<string>();
    for (const entry of sessionEntries.value) {
      if (tokenIsCommon(entry)) names.add(tokenNameKey(entry.name));
    }
    return names;
  });

  /** Токен из общей коллекции, а не только этого диалога. */
  function isSharedToken(name: string): boolean {
    return sharedTokenNames.value.has(tokenNameKey(name));
  }

  function dialogTokenLookup(name: string): string | undefined {
    const key = tokenNameKey(name);
    const direct = sessionEntries.value.find((entry) => tokenNameKey(entry.name) === key);
    if (direct) return direct.value;
    const alias = aliasByName(dialogAliases.value, name);
    if (!alias) {
      // Значение из чужого диалога агент получает под чужим именем и так же
      // отвечает. Имена уникальны на весь справочник, поэтому значение то самое.
      return deps.tokenEntryByName(name)?.value;
    }
    const sourceKey = tokenNameKey(alias.source);
    return sessionEntries.value.find((entry) => tokenNameKey(entry.name) === sourceKey)?.value;
  }

  /**
   * Связи этого диалога: токен справочника уже стоит в тексте
   * или для записи задано имя только этого диалога.
   * Справочник другого диалога защиту здесь не держит.
   */
  function dialogTokenLinks(): string[] {
    // Только то, что этот диалог видит: токен чужого диалога защиту здесь не держит.
    const dict = new Set(sessionEntries.value.map((entry) => entry.name.toLocaleLowerCase()));
    const seen = new Set<string>();
    const links: string[] = [];
    for (const alias of dialogAliases.value) {
      const key = alias.source.toLocaleLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      links.push(alias.name);
    }
    for (const name of dialogTokenNames.value) {
      const key = name.toLocaleLowerCase();
      if (!dict.has(key) || seen.has(key)) continue;
      seen.add(key);
      links.push(name);
    }
    return links;
  }

  async function saveDialogAlias(name: string, source: string): Promise<void> {
    if (tokenNameKey(name) === tokenNameKey(source)) return;
    const id = deps.sessionId();
    if (!id) {
      pendingAliases.value = upsertAlias(pendingAliases.value, name, source);
      return;
    }
    await deps.setSessionTokenAlias(id, name, source);
  }

  /** Имя из плашки: чужая запись справочника не переписывается. */
  async function commitDialogName(name: string, source: string): Promise<string | null> {
    const next = name.trim();
    if (!isValidTokenName(next)) return null;
    const other = deps.tokenEntryByName(next);
    if (other && tokenNameKey(other.name) !== tokenNameKey(source)) {
      deps.setError(deps.t("tokens.error.name_duplicate"));
      return null;
    }
    await saveDialogAlias(next, source);
    return next;
  }

  return {
    pendingSessionTokenIds,
    pendingAliases,
    scopeForNewToken,
    noteSessionToken,
    dialogTokenNames,
    nameSuggestions,
    nameSuggestionGroups,
    dialogAliases,
    sessionEntries,
    visibleTokenNames,
    autoTokenNames,
    isAutoToken,
    sharedTokenNames,
    isSharedToken,
    dialogTokenLookup,
    dialogTokenLinks,
    saveDialogAlias,
    commitDialogName,
  };
}
