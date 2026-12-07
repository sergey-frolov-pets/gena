// @vitest-environment jsdom
/**
 * Регрессия 30.11.2026: после выпуска ключа для ПД вызывался load(),
 * а probePii() внутри него обнулял piiCode — блок «готово» исчезал
 * за миг до того, как Сергей успевал скопировать подключение.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLocale } from "@/i18n";
import type { GenaServer } from "@/storage/types";

const PROBE = {
  address: "https://api.gena-ai.space",
  defaultModel: "qwen3-235b",
  models: ["qwen3-235b"],
};

const client = {
  status: vi.fn(async () => ({ role: "owner" })),
  listAccess: vi.fn(async () => ({ items: [], max: 10 })),
  listProjects: vi.fn(async () => []),
  piiProbe: vi.fn(async () => PROBE),
  createAccess: vi.fn(async () => ({
    access: { id: "a1", label: "ПД", scope: "pii", projects: [] },
    code: "gena_pii_S3CRET",
  })),
};

vi.mock("@/lib/server/gena-server", () => ({
  clientFor: vi.fn(async () => client),
}));
vi.mock("@/lib/privacy/model-settings", () => ({
  savePrivacyModel: vi.fn(async () => undefined),
}));

import AccessModal from "./AccessModal.vue";

const server = {
  id: "s1",
  name: "api.gena-ai.space",
  url: "https://api.gena-ai.space",
  token: "t",
} as unknown as GenaServer;

async function mountModal() {
  // Модалка живёт в дереве всегда и открывается сменой пропа open — так же, как
  // в ConnectionsView. Монтировать сразу с open: true нельзя: watch не сработает.
  const wrapper = mount(AccessModal, { props: { open: false, server } });
  await wrapper.setProps({ open: true });
  await flushPromises();
  return wrapper;
}

describe("AccessModal: ключ для ПД", () => {
  beforeEach(() => {
    useLocale().setLocale("ru");
    client.createAccess.mockClear();
  });

  it("показывает выпущенный ключ и после перезагрузки списка", async () => {
    const wrapper = await mountModal();
    const button = wrapper
      .findAll("button")
      .find((item) => item.text().includes("Выпустить ключ для ПД"));
    expect(button).toBeTruthy();

    await button!.trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.createAccess).toHaveBeenCalledTimes(1);
    // load() должен был пройти: список перечитан, проба ПД — дважды.
    expect(client.listAccess).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain("gena_pii_S3CRET");
    expect(wrapper.text()).toContain("qwen3-235b");
    expect(wrapper.text()).toContain("Копировать подключение");
  });
});
