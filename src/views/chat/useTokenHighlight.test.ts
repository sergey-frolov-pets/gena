/**
 * Подсветка поля и ленты: что считаем токеном, что предлагаем заменить,
 * что не подсвечиваем после отказа. Модуль вынесен из ChatView — тест держит
 * поведение независимо от экрана.
 */
import { nextTick, ref } from "vue";
import { describe, expect, it } from "vitest";
import { useTokenHighlight } from "./useTokenHighlight";

interface Entry {
  name: string;
  value: string;
  variants?: string[];
}

function setup(options: {
  token?: boolean;
  draft?: string;
  entries?: Entry[];
  privacyText?: string;
  findings?: {
    start: number;
    end: number;
    origin?: "auto" | "manual";
    status?: "open" | "ignored" | "tokenized";
  }[];
} = {}) {
  const draft = ref(options.draft ?? "");
  const token = ref(options.token ?? true);
  const entries = ref<Entry[]>(options.entries ?? []);
  const privacyText = ref(options.privacyText ?? "");
  const findings = ref<
    {
      start: number;
      end: number;
      origin?: "auto" | "manual";
      status?: "open" | "ignored" | "tokenized";
    }[]
  >(options.findings ?? []);

  const api = useTokenHighlight({
    session: () => (token.value ? ({ id: "s1" } as never) : undefined),
    draft: () => draft.value,
    displayValues: () => false,
    entries: () => entries.value as never,
    privacyText: () => privacyText.value,
    privacyFindings: () => findings.value,
    isTokenSession: () => token.value,
    displayContent: (text) => `plain:${text}`,
    tokenEntryByName: (name) => entries.value.find((item) => item.name === name) as never,
    dialogTokenLookup: () => undefined,
    isAutoToken: () => false,
    isSharedToken: () => false,
  });

  return { draft, token, entries, privacyText, findings, ...api };
}

describe("useTokenHighlight", () => {
  it("в обычном режиме подсветки нет, лента остаётся текстом", () => {
    const h = setup({ token: false, draft: "⟦вклад⟧" });
    expect(h.highlightParts.value).toEqual([]);
    expect(h.markedContent("текст", "m1")).toBe("plain:текст");
  });

  it("подсветка поля собирается из токенов черновика", () => {
    const h = setup({ draft: "⟦вклад⟧ и остальное", entries: [{ name: "вклад", value: "ВТБ" }] });
    expect(h.highlightParts.value.length).toBeGreaterThan(0);
    expect(h.highlightParts.value[0]).toMatchObject({ text: "⟦вклад⟧", token: true });
  });

  it("отказ от замены убирает форму из находок, остальные остаются", () => {
    const h = setup({
      draft: "ВТБ и ВТБ",
      entries: [{ name: "вклад", value: "ВТБ" }],
    });
    expect(h.offerSpans.value).toHaveLength(2);

    h.refusedOffers.value = [h.offerKey("ВТБ")];
    expect(h.offerSpans.value).toHaveLength(0);
  });

  it("кандидаты щита живут только на просканированном тексте", async () => {
    const h = setup({ draft: "телефон 8 916 000-00-00", privacyText: "телефон 8 916 000-00-00" });
    h.findings.value = [{ start: 8, end: 22 }];
    expect(h.candidateSpans.value).toHaveLength(1);

    // Человек допечатал — позиции сдвинулись, подсветка снимается до нового скана.
    h.draft.value = "телефон 8 916 000-00-00 и ещё";
    await nextTick();
    expect(h.candidateSpans.value).toEqual([]);
  });

  it("ручные и игнор-находки помечают спаны manual/ignored", () => {
    const h = setup({ draft: "Иван и Пётр", privacyText: "Иван и Пётр" });
    h.findings.value = [
      { start: 0, end: 4, origin: "manual", status: "open" },
      { start: 7, end: 11, origin: "auto", status: "ignored" },
    ];
    expect(h.candidateSpans.value).toEqual([
      { start: 0, end: 4, kind: "candidate", manual: true, ignored: false },
      { start: 7, end: 11, kind: "candidate", manual: false, ignored: true },
    ]);
    const parts = h.highlightParts.value.filter((part) => part.candidate);
    expect(parts).toEqual([
      { text: "Иван", token: false, candidate: true, manual: true },
      { text: "Пётр", token: false, candidate: true, ignored: true },
    ]);
  });

  it("формы пишутся по ревизии: смена написания видна подсветке", () => {
    const h = setup({ draft: "⟦вклад⟧", entries: [{ name: "вклад", value: "вклад" }] });
    const before = h.formRevision.value;
    h.touchForms();
    expect(h.formRevision.value).toBe(before + 1);
  });

  it("написания записи: значение и варианты без дублей", () => {
    const h = setup({ entries: [{ name: "вклад", value: "ВТБ", variants: ["втб", "ВТБ "] }] });
    // Дубли по регистру не повторяем: «ВТБ» и «втб» — одна форма.
    expect(h.spellingsOf("вклад")).toEqual(["ВТБ"]);
    expect(h.spellingsOf("нет-такой")).toEqual([]);
  });

  it("подложка и видимый текст поля совпадают по сумме кусков", () => {
    const draft = ref("о ⟦вклад⟧ и ⟦сумма⟧");
    const display = ref(true);
    const entries = [
      { name: "вклад", value: "вклад ВТБ" },
      { name: "сумма", value: "1200" },
    ];
    const h = useTokenHighlight({
      session: () => ({ id: "s1" } as never),
      draft: () => draft.value,
      displayValues: () => display.value,
      entries: () => entries as never,
      privacyText: () => draft.value,
      privacyFindings: () => [],
      isTokenSession: () => true,
      displayContent: (text) => text,
      tokenEntryByName: (name) => entries.find((item) => item.name === name) as never,
      dialogTokenLookup: (name) => entries.find((item) => item.name === name)?.value,
      isAutoToken: () => false,
      isSharedToken: () => false,
    });
    h.tokenForms.set("вклад#0", "вкладе");
    h.touchForms();
    expect(h.highlightMatchesField()).toBe(true);
    display.value = false;
    expect(h.highlightMatchesField()).toBe(true);
  });
});
