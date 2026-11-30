// @vitest-environment jsdom
/**
 * Smoke-тест вложений: сетка миниатюр ограничена четырьмя, документы идут
 * отдельной строкой, а открытие, скачивание и «Поделиться» уходят наружу.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { MessageAttachment } from "@/storage/types";
import AttachmentsBlock from "./AttachmentsBlock.vue";

function image(id: string, name = "фото.jpg"): MessageAttachment {
  return { id, kind: "image", refUrl: `url-${id}`, thumb: "data:", name } as MessageAttachment;
}

function file(name: string, bytes = 2048): MessageAttachment {
  return { id: name, kind: "file", name, bytes, refUrl: `url-${name}` } as MessageAttachment;
}

function factory(overrides: Record<string, unknown> = {}) {
  return mount(AttachmentsBlock, {
    props: { images: [], files: [], ...overrides },
    global: { directives: { tip: {} } },
  });
}

describe("AttachmentsBlock (smoke)", () => {
  it("показывает не больше четырёх миниатюр и считает их в data-count", () => {
    const images = ["a", "b", "c", "d", "e"].map((id) => image(id));
    const wrapper = factory({ images });
    expect(wrapper.findAll(".chat-panel__image")).toHaveLength(4);
    expect(wrapper.find(".chat-panel__images").attributes("data-count")).toBe("4");
  });

  it("одна картинка — одна колонка", () => {
    const wrapper = factory({ images: [image("a")] });
    expect(wrapper.find(".chat-panel__images").attributes("data-count")).toBe("1");
  });

  it("документ показывает имя и размер", () => {
    const wrapper = factory({ files: [file("отчёт.pdf", 2048)] });
    const badge = wrapper.find(".chat-panel__file-badge");
    expect(badge.text()).toContain("отчёт.pdf");
    expect(badge.text()).toContain("2");
  });

  it("клик по картинке просит открыть вложение", async () => {
    const wrapper = factory({ images: [image("a", "кот.png")] });
    await wrapper.find(".chat-panel__image").trigger("click");
    const open = wrapper.emitted("open");
    expect(open).toHaveLength(1);
    expect((open?.[0]?.[0] as MessageAttachment).name).toBe("кот.png");
  });

  it("кнопки скачивания и «Поделиться» отдают событие с вложением и мышью", async () => {
    const wrapper = factory({ files: [file("смета.xlsx")] });
    const buttons = wrapper.findAll(".chat-panel__attach-button");
    await buttons[0].trigger("click");
    await buttons[1].trigger("click");
    const save = wrapper.emitted("save");
    const share = wrapper.emitted("share");
    expect((save?.[0]?.[0] as MessageAttachment).name).toBe("смета.xlsx");
    expect(save?.[0]?.[1]).toBeInstanceOf(MouseEvent);
    expect((share?.[0]?.[0] as MessageAttachment).name).toBe("смета.xlsx");
  });

  it("загрузка картинки сообщает наверх, чтобы лента держала низ", async () => {
    const wrapper = factory({ images: [image("a")] });
    await wrapper.find(".chat-panel__image img").trigger("load");
    expect(wrapper.emitted("imageLoad")).toHaveLength(1);
  });

  it("без имени картинка подписана нейтрально", () => {
    const wrapper = factory({ images: [image("a", "")] });
    expect(wrapper.find(".chat-panel__image").attributes("aria-label")).toBe("attachment");
  });
});
