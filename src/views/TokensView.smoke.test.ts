// @vitest-environment jsdom
/** Справочник масок: значения закрыты, поиск, правка не портит запись. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { loadTokens, removeTokens, saveToken, tokenEntries } from "@/lib/tokens/registry";
import TokensView from "./TokensView.vue";
import TokenEditSheet from "./tokens/TokenEditSheet.vue";
import { filterMasks } from "./tokens/filter-masks";

let view: VueWrapper;

beforeEach(async () => {
  await loadTokens();
  await removeTokens(tokenEntries.value.map((entry) => entry.id));
  await saveToken({ name: "имя10", value: "Анна Пример", shared: true });
  await saveToken({ name: "имя2", value: "Пётр Образцов", variants: ["Образцова"], shared: true });
  await saveToken({
    name: "адрес1",
    value: "Примерск\nТестовая, 1",
    sessionId: "s1",
    shared: false,
    type: "geo",
    ordinal: 1,
  });
  view = mount(TokensView, { attachTo: document.body, global: { stubs: { teleport: true } } });
  await expect.poll(() => view.findAll(".masks__row").length).toBe(3);
});

afterEach(() => view.unmount());

const names = () => view.findAll(".masks__name").map((item) => item.text());

async function edit(name: string) {
  await view.findAll(".masks__open").find((item) => item.text().includes(name))!.trigger("click");
  return view.getComponent(TokenEditSheet);
}

describe("TokensView", () => {
  it("значения закрыты, пока их не открыли", async () => {
    expect(view.text()).not.toContain("Образцов");
    await view.findAll(".masks__eye")[1].trigger("click");
    expect(view.text()).toContain("Пётр Образцов");
    expect(view.text()).not.toContain("Анна Пример");
  });

  it("номера по порядку, поиск по другому написанию, фильтр чатов", async () => {
    expect(names()).toEqual(["адрес1", "имя2", "имя10"]);
    await view.get(".masks__search").setValue("образцова");
    expect(names()).toEqual(["имя2"]);
    expect(filterMasks(tokenEntries.value, "", "chat").map((entry) => entry.name)).toEqual(["адрес1"]);
  });

  it("правка заметки сохраняет чат, тип и перенос строки в значении", async () => {
    const sheet = await edit("адрес1");
    await sheet.get("input[type=text]:not([maxlength])").setValue("Офис");
    await sheet.get("form").trigger("submit");
    await expect.poll(() => view.findComponent(TokenEditSheet).exists()).toBe(false);
    expect(tokenEntries.value.find((entry) => entry.name === "адрес1")).toMatchObject({
      value: "Примерск\nТестовая, 1",
      note: "Офис",
      sessionId: "s1",
      shared: false,
      type: "geo",
      ordinal: 1,
    });
  });

  it("занятое имя: ошибка в окне, набранное на месте", async () => {
    const sheet = await edit("имя2");
    const name = sheet.get<HTMLInputElement>("input[maxlength]");
    await name.setValue("имя10");
    await sheet.get("form").trigger("submit");
    await flushPromises();
    await expect.poll(() => sheet.find("[role=alert]").exists()).toBe(true);
    expect(name.element.value).toBe("имя10");
    await sheet.get(".mask-edit__backdrop").trigger("click");
    expect(view.findComponent(TokenEditSheet).exists()).toBe(true);
  });

  it("кнопка «Добавить»: новая маска общая и видна в списке", async () => {
    await view.get(".masks__search").setValue("имя2");
    await view.get(".masks__add").trigger("click");
    const sheet = view.getComponent(TokenEditSheet);
    await sheet.get("textarea").setValue("ООО «Ромашка»");
    await sheet.get("input[maxlength]").setValue("компания1");
    await sheet.get("form").trigger("submit");
    await expect.poll(() => names()).toEqual(["адрес1", "имя2", "имя10", "компания1"]);
    expect(tokenEntries.value.find((entry) => entry.name === "компания1")).toMatchObject({
      value: "ООО «Ромашка»",
      shared: true,
    });
  });
});
