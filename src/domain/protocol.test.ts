/**
 * Матрица «протокол × возможность» и согласованность реестра транспортов.
 *
 * Таблица в домене — единственный источник правды: транспорт обязан отдавать
 * ровно её значения, иначе UI скроет контрол, а операция всё-таки отработает.
 */
import { describe, expect, it } from "vitest";
import { CAPABILITIES, MODEL_SOURCES, NotSupportedError, capabilitiesOfProtocol, modelSourceOf, protocolForm, FORMS } from "@/domain/protocol";
import type { Protocol } from "@/domain/agent";
import { getTransport } from "@/infrastructure/transports";
import { httpJsonTransport } from "@/infrastructure/transports/http-json";
import { openaiTransport } from "@/infrastructure/transports/openai";
import { picoTransport } from "@/infrastructure/transports/pico-ws";

const PROTOCOLS: Protocol[] = ["http_json", "openai", "model_pool", "model_mix", "pico_ws"];
const KEYS = ["media", "stream", "resume", "cancel", "tools", "llm", "balance"] as const;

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
      http_json: "0000000",
      openai: "0100011",
      model_pool: "0100011",
      model_mix: "0100010",
      pico_ws: "1111100",
    });
  });

  it("баланс есть только у провайдеров с прямым API", () => {
    const withBalance = (Object.keys(CAPABILITIES) as Protocol[]).filter(
      (p) => CAPABILITIES[p].balance,
    );
    expect(withBalance.sort()).toEqual(["model_pool", "openai"]);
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

describe("поля формы подключения", () => {
  it("таблица покрывает все протоколы и все поля", () => {
    const fields = Object.keys(FORMS.http_json);
    for (const protocol of Object.keys(CAPABILITIES) as Protocol[]) {
      expect(Object.keys(FORMS[protocol]).sort()).toEqual([...fields].sort());
    }
  });

  it("http_json: адрес, лимиты, модель, без пула", () => {
    expect(protocolForm("http_json")).toMatchObject({
      address: true,
      models: false,
      routes: false,
      contextSize: true,
      callLimit: true,
      llmModel: true,
      systemPrompt: false,
    });
  });

  it("openai: пресет провайдера, модели, системный промпт", () => {
    expect(protocolForm("openai")).toMatchObject({
      providerPreset: true,
      models: true,
      routes: false,
      callLimit: true,
      llmModel: false,
      systemPrompt: true,
    });
  });

  it("model_pool: без лимита вызовов, как у одного подключения", () => {
    expect(protocolForm("model_pool")).toMatchObject({
      models: true,
      preferFree: true,
      callLimit: false,
      systemPrompt: true,
    });
  });

  it("model_mix: маршруты вместо адреса и ключа", () => {
    expect(protocolForm("model_mix")).toMatchObject({
      address: false,
      key: false,
      routes: true,
      preferFree: true,
      models: false,
      callLimit: false,
    });
  });

  it("pico_ws: без размера контекста и без модели", () => {
    expect(protocolForm("pico_ws")).toMatchObject({
      contextSize: false,
      callLimit: true,
      llmModel: false,
      providerPreset: false,
    });
  });

  it("неизвестный протокол — как http_json", () => {
    expect(protocolForm(undefined)).toEqual(FORMS.http_json);
  });

  it("список моделей и маршруты — только у протоколов прямого разговора с моделью", () => {
    for (const protocol of Object.keys(CAPABILITIES) as Protocol[]) {
      const form = FORMS[protocol];
      const llm = CAPABILITIES[protocol].llm;
      // Прямой разговор с моделью всегда чем-то задаётся: списком моделей или маршрутами.
      expect(form.models || form.routes).toBe(llm);
    }
  });
});

describe("источник списка моделей", () => {
  it("таблица покрывает все протоколы", () => {
    for (const p of PROTOCOLS) expect(MODEL_SOURCES[p], p).toBeDefined();
  });

  it("одна модель у openai, пул у model_pool, нигде больше", () => {
    expect(modelSourceOf("openai")).toBe("single");
    expect(modelSourceOf("model_pool")).toBe("pool");
    expect(modelSourceOf("model_mix")).toBe("none");
    expect(modelSourceOf("http_json")).toBe("none");
    expect(modelSourceOf("pico_ws")).toBe("none");
  });

  it("нет поля protocol → none", () => {
    expect(modelSourceOf(undefined)).toBe("none");
  });

  it("источник моделей есть только там, где баланс", () => {
    for (const p of PROTOCOLS) {
      if (modelSourceOf(p) !== "none") expect(CAPABILITIES[p].balance, p).toBe(true);
    }
  });
});
