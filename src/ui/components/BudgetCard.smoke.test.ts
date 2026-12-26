// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { BudgetCard } from "@/application/provider-budgets";
import BudgetCardView from "./BudgetCard.vue";

const base: BudgetCard = { agentId: "a", name: "OpenRouter", host: "openrouter.ai", budgets: [], topUpUrl: "https://x.example" };

describe("BudgetCard (smoke)", () => {
  it("рисует строку на каждый бюджет, а полосу только при известном потолке", () => {
    const wrapper = mount(BudgetCardView, {
      props: {
        card: {
          ...base,
          budgets: [
            { kind: "balance", unit: "money", currency: "USD", remaining: 7 },
            { kind: "key", unit: "money", currency: "USD", remaining: 1, limit: 20 },
          ],
        },
      },
    });
    expect(wrapper.findAll("li")).toHaveLength(2);
    expect(wrapper.findAll(".bar")).toHaveLength(1);
    expect(wrapper.find(".bar i").attributes("style")).toContain("5%");
    expect(wrapper.findAll("li")[1].classes()).toContain("level-low");
  });

  it("ошибка не прячет прошлый остаток, а молчащего провайдера можно заполнить вручную", async () => {
    const failed = mount(BudgetCardView, {
      props: { card: { ...base, budgets: [{ kind: "balance", unit: "money", remaining: 7 }] }, error: "сбой" },
    });
    expect(failed.find(".error").text()).toBe("сбой");
    expect(failed.findAll("li")).toHaveLength(1);

    const silent = mount(BudgetCardView, { props: { card: { ...base, gap: "noApi" } } });
    await silent.find("button").trigger("click");
    expect(silent.emitted("manual")).toHaveLength(1);
  });
});
