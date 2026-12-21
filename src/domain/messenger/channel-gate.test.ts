import { describe, expect, it } from "vitest";
import { channelBlock, channelSpend, tightestCap } from "./channel-gate";

const prices = { "gpt-test": "$1 / $2 per 1M" };

describe("channelSpend", () => {
  it("считает токены, деньги и вызовы комнаты и участника", () => {
    const spend = channelSpend(
      [
        {
          role: "assistant",
          responderId: "m1",
          model: "gpt-test",
          usage: { prompt_tokens: 1000, completion_tokens: 500 },
        },
      ],
      prices,
    );
    expect(spend.room).toEqual({ tokens: 1500, money: 0.002, calls: 1 });
    expect(spend.byMember.m1?.calls).toBe(1);
    expect(spend.moneyUnknown).toBe(false);
  });
});

describe("channelBlock", () => {
  const spent = { tokens: 0, money: 0, calls: 0 };

  it("не зовёт модель вне перечня", () => {
    expect(
      channelBlock({
        engage: [{ memberId: "m1" }],
        agentId: "m2",
        roomCap: {},
        memberCap: {},
        spentRoom: spent,
        spentMember: spent,
        moneyUnknown: false,
      }),
    ).toBe("engage");
  });

  it("останавливает агента на потолке токенов", () => {
    expect(
      channelBlock({
        engage: [{ memberId: "m1", limitTokens: 100 }],
        agentId: "m1",
        roomCap: {},
        memberCap: { tokens: 100 },
        spentRoom: spent,
        spentMember: { tokens: 100, money: 0, calls: 1 },
        moneyUnknown: false,
      }),
    ).toBe("cap");
  });

  it("при неизвестной цене денежный потолок останавливает агента", () => {
    expect(
      channelBlock({
        engage: [{ memberId: "m1" }],
        agentId: "m1",
        roomCap: { money: 1 },
        memberCap: {},
        spentRoom: spent,
        spentMember: spent,
        moneyUnknown: true,
      }),
    ).toBe("cap");
  });

  it("пускает модель из перечня, пока потолок не выбран", () => {
    expect(
      channelBlock({
        engage: [{ memberId: "m1" }],
        agentId: "m1",
        roomCap: { calls: 3 },
        memberCap: { calls: 5 },
        spentRoom: { tokens: 0, money: 0, calls: 2 },
        spentMember: spent,
        moneyUnknown: false,
      }),
    ).toBeNull();
  });
});

describe("tightestCap", () => {
  it("берёт меньший положительный потолок и пропускает ноль", () => {
    expect(tightestCap(0, 4, 2)).toBe(2);
    expect(tightestCap(0, undefined)).toBeUndefined();
  });
});
