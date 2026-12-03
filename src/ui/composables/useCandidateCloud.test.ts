import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useCandidateCloud } from "./useCandidateCloud";
import type { Finding } from "@/domain/privacy/detect";

const sum: Finding = { start: 8, end: 17, type: "money", value: "250 000 ₽", confidence: 1 };

function makeCloud(text = "кот спит, 250 000 ₽ ждут", findings: Finding[] = []) {
  const draft = ref(text);
  const apply = vi.fn();
  const applyWord = vi.fn();
  const ignore = vi.fn();
  const restore = vi.fn();
  const cloud = useCandidateCloud({
    draft,
    composerEl: () => null,
    enabled: () => true,
    findings: () => findings,
    candidates: () => [],
    taken: () => [],
    isIgnored: () => false,
    visibleOffset: (offset) => offset,
    scroll: () => ({ left: 0, top: 0 }),
    el: () => null,
    compact: () => true,
    apply,
    applyWord,
    ignore,
    restore,
  });
  return { cloud, apply, applyWord, ignore, restore };
}

describe("useCandidateCloud", () => {
  it("тап по обычному слову открывает решение по слову, а не по находке", () => {
    const { cloud } = makeCloud();
    expect(cloud.openAt(1)).toBe(true);
    expect(cloud.picked.value).toBeNull();
    expect(cloud.pickedWord.value).toEqual({ start: 0, end: 3 });
  });

  it("тап по пробелу слово не выдумывает", () => {
    // Двойной пробел: слева от каретки тоже пробел, слова нет.
    const { cloud } = makeCloud("кот  спит");
    expect(cloud.openAt(4)).toBe(false);
    expect(cloud.pickedWord.value).toBeNull();
  });

  it("имя из панели уходит в скрытие слова и закрывает панель", () => {
    const { cloud, applyWord, apply } = makeCloud();
    cloud.openAt(1);
    cloud.applyOther("любимец");
    expect(applyWord).toHaveBeenCalledWith({ start: 0, end: 3 }, "любимец");
    expect(apply).not.toHaveBeenCalled();
    expect(cloud.pickedWord.value).toBeNull();
  });

  it("находка важнее слова: тап по сумме не даёт решения по слову", () => {
    const { cloud } = makeCloud("кот спит, 250 000 ₽ ждут", [sum]);
    expect(cloud.openAt(sum.start + 1)).toBe(true);
    expect(cloud.picked.value).toEqual(sum);
    expect(cloud.pickedWord.value).toBeNull();
  });
});

describe("useCandidateCloud: диапазон", () => {
  const person: Finding = { start: 0, end: 4, type: "person", value: "Иван", confidence: 1 };
  const ivan = { key: "иван", name: "Иван1", type: "person" } as never;

  function makeRangeCloud(text = "Иван Петров звонил") {
    const draft = ref(text);
    const cloud = useCandidateCloud({
      draft,
      composerEl: () => null,
      enabled: () => true,
      findings: () => [person],
      candidates: () => [ivan],
      taken: () => [],
      isIgnored: () => false,
      visibleOffset: (offset) => offset,
      scroll: () => ({ left: 0, top: 0 }),
      el: () => null,
      compact: () => false,
      apply: vi.fn(),
      applyWord: vi.fn(),
      ignore: vi.fn(),
      restore: vi.fn(),
    });
    return { cloud, draft };
  }

  it("тап по соседнему слову расширяет находку до диапазона и сохраняет имя", () => {
    const { cloud } = makeRangeCloud();
    expect(cloud.openAt(2)).toBe(true);
    expect(cloud.picked.value).toEqual(person);
    expect(cloud.openAt(7)).toBe(true);
    expect(cloud.picked.value).toBeNull();
    expect(cloud.pickedWord.value).toEqual({ start: 0, end: 11 });
    expect(cloud.pickedName.value).toBe("Иван1");
  });

  it("открытый диапазон отдаёт наружу весь фрагмент", () => {
    const { cloud, draft } = makeRangeCloud();
    cloud.openAt(2);
    cloud.openAt(7);
    const span = cloud.pickedWord.value!;
    expect(draft.value.slice(span.start, span.end)).toBe("Иван Петров");
  });

  it("тап по далёкому слову начинает новое решение по слову", () => {
    const { cloud } = makeRangeCloud();
    cloud.openAt(2);
    cloud.openAt(14);
    expect(cloud.picked.value).toBeNull();
    expect(cloud.pickedWord.value).toEqual({ start: 12, end: 18 });
    expect(cloud.pickedName.value).toBe("");
  });
});
