/**
 * Матрица «протокол × возможность» и согласованность реестра транспортов.
 *
 * Таблица в домене — единственный источник правды: транспорт обязан отдавать
 * ровно её значения, иначе UI скроет контрол, а операция всё-таки отработает.
 */
import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  NotSupportedError,
  capabilitiesOfProtocol,
} from "@/domain/protocol";
import type { Protocol } from "@/domain/agent";
import { getTransport } from "@/infrastructure/transports";
import { httpJsonTransport } from "@/infrastructure/transports/http-json";
import { openaiTransport } from "@/infrastructure/transports/openai";
import { picoTransport } from "@/infrastructure/transports/pico-ws";

const PROTOCOLS: Protocol[] = ["http_json", "openai", "model_pool", "model_mix", "pico_ws"];
const KEYS = ["media", "stream", "resume", "cancel", "tools", "llm"] as const;

function agentWith(protocol: Protocol) {
  return { protocol } as never;
}

describe("таблица возможностей", () => {
  it("покрывает все протоколы", () => {
    for (const p of PROTOCOLS) {
      expect(CAPABILITIES[p], p).toBeDefined();
      for (const k of KEYS) expect(typeof CAPABILITIES[p][k], `${p}.${k}`).toBe("boolean");
    }
  });

  it("нет поля protocol → http_json", () => {
    expect(capabilitiesOfProtocol(undefined)).toEqual(CAPABILITIES.http_json);
  });

  it("матрица целиком", () => {
    expect(
      Object.fromEntries(
        PROTOCOLS.map((p) => [p, KEYS.map((k) => (CAPABILITIES[p][k] ? 1 : 0)).join("")]),
      ),
    ).toEqual({
      http_json: "000000",
      openai: "010001",
      model_pool: "010001",
      model_mix: "010001",
      pico_ws: "111110",
    });
  });
});

describe("реестр транспортов отдаёт таблицу домена", () => {
  it.each(PROTOCOLS)("%s", (p) => {
    expect(getTransport(agentWith(p)).capabilities).toEqual(CAPABILITIES[p]);
  });

  it("методы сверх возможностей не объявлены", () => {
    expect(httpJsonTransport.listen).toBeUndefined();
    expect(httpJsonTransport.cancel).toBeUndefined();
    expect(openaiTransport.listen).toBeUndefined();
    expect(openaiTransport.cancel).toBeUndefined();
    expect(picoTransport.listen).toBeTypeOf("function");
    expect(picoTransport.cancel).toBeTypeOf("function");
  });
});

describe("NotSupportedError", () => {
  it("вложения в http_json — отказ, а не молчаливая потеря", async () => {
    await expect(
      httpJsonTransport.send(
        {
          agent: { protocol: "http_json", address: "http://x" } as never,
          apiKey: "",
          sessionId: "s",
          message: "hi",
          media: ["data:image/png;base64,AA"],
          history: [],
          signal: new AbortController().signal,
        },
        {},
      ),
    ).rejects.toBeInstanceOf(NotSupportedError);
  });

  it("вложения в openai — отказ до сетевого запроса", async () => {
    let called = false;
    await expect(
      openaiTransport.send(
        {
          agent: { protocol: "openai", address: "http://x" } as never,
          apiKey: "",
          sessionId: "s",
          message: "hi",
          media: ["data:image/png;base64,AA"],
          history: [],
          signal: new AbortController().signal,
          fetchImpl: (async () => {
            called = true;
            throw new Error("should not fetch");
          }) as never,
        },
        {},
      ),
    ).rejects.toBeInstanceOf(NotSupportedError);
    expect(called).toBe(false);
  });

  it("текст ошибки называет протокол и операцию", () => {
    const e = new NotSupportedError("http_json", "media");
    expect(e.message).toBe("protocol http_json does not support media");
    expect(e.name).toBe("NotSupportedError");
  });
});
