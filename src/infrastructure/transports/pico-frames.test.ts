/**
 * Формат кадров Pico на общих примерах: `client.json` — кадры Gena,
 * `server.json` — что на них ответил настоящий код GenaClaw. Перезапись и
 * сверка: `node scripts/pico-fixtures.mjs <папка GenaClaw> [--check]`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import client from "@/test/fixtures/pico/client.json";
import server from "@/test/fixtures/pico/server.json";
import type { Agent } from "@/storage/types";
import type { PicoFrame, PicoSocketCtor } from "./pico-connection";
import {
  cancelFrame,
  messageFrame,
  parsePicoFrame,
  pingFrame,
  resumeFrame,
  type PicoEvent,
} from "./pico-frames";
import { makePicoTransport } from "./pico-ws";
import type { TransportEvents, TransportUpload } from "./types";

const NOW = 1_800_000_000_000;
const frames = server.frames as Record<string, PicoFrame>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("кадры Gena → GenaClaw", () => {
  const file: TransportUpload = {
    dataUrl: "data:text/plain;base64,aGVsbG8=",
    filename: "note.txt",
    contentType: "text/plain",
  };
  const chunk = (part: number, dataUrl: string): TransportUpload => ({
    dataUrl,
    filename: "big.txt",
    contentType: "text/plain",
    type: "chunk",
    uploadId: "upload-1",
    part,
    parts: 2,
    totalSize: 5,
    sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  });

  it("ping и turn.resume совпадают с примерами (id случайный)", () => {
    expect(pingFrame()).toEqual({ ...client.ping, id: expect.any(String) });
    expect(resumeFrame(client.resume.payload.since)).toEqual({
      ...client.resume,
      id: expect.any(String),
    });
  });

  it("cancel совпадает с примером", () => {
    expect(cancelFrame("cancel-1")).toEqual(client.cancelIdle);
  });

  it("message.send: текст, картинка, файл и нарезанный файл", () => {
    expect(messageFrame("req-1", { message: "" })).toEqual(client.emptyMessage);
    expect(messageFrame("req-2", { message: "привет", media: [], attachments: [] })).toEqual(
      client.message,
    );
    expect(
      messageFrame("req-3", { message: "посмотри", media: ["data:image/png;base64,aGVsbG8="] }),
    ).toEqual(client.messageWithImage);
    expect(messageFrame("req-4", { message: "прочитай", attachments: [file] })).toEqual(
      client.messageWithFile,
    );
    expect(
      messageFrame("req-5", {
        message: "большой файл",
        attachments: [
          chunk(1, "data:text/plain;base64,aGVs"),
          chunk(2, "data:text/plain;base64,bG8="),
        ],
      }),
    ).toEqual(client.messageWithChunks);
  });

  it("GenaClaw передаёт агенту текст и картинку", () => {
    expect(server.inbound.message).toEqual({ content: "привет", media: 0 });
    expect(server.inbound.messageWithImage).toEqual({ content: "посмотри", media: 1 });
  });
});

describe("кадры GenaClaw → Gena", () => {
  const model = "gpt-5.4";
  const usage = { input_tokens: 120, output_tokens: 30, total_tokens: 150 };
  const expected: Record<keyof typeof server.frames, PicoEvent> = {
    pong: { type: "pong" },
    cancelRejected: {
      type: "cancelAck",
      requestId: "cancel-1",
      result: { accepted: false, reason: "no_active_turn" },
    },
    cancelAccepted: {
      type: "cancelAck",
      requestId: "cancel-2",
      result: { accepted: true, reason: "cancel_requested" },
    },
    error: {
      type: "error",
      requestId: "req-1",
      code: "empty_content",
      message: "message content is empty",
    },
    // Известное расхождение: Gena шлёт файл без `type`, а GenaClaw 2aa16a1
    // принимает такое вложение за картинку и отклоняет.
    fileRejected: {
      type: "error",
      requestId: "req-4",
      code: "invalid_media",
      message: "attachments[0]: only inline image data URLs are supported",
    },
    typingStart: { type: "typing", on: true },
    typingStop: { type: "typing", on: false },
    placeholder: { type: "other" },
    thoughtCreate: { type: "step", id: "srv-2", kind: "thought", content: "думаю" },
    thoughtUpdate: { type: "step", id: "srv-2", kind: "thought", content: "думаю дальше" },
    toolCalls: { type: "step", id: "srv-3", kind: "tool_calls", content: "Читаю README.md", model },
    answerCreate: { type: "text", id: "srv-4", content: "При", attachments: [], model },
    answerUpdate: { type: "text", id: "srv-4", content: "Привет", attachments: [], model },
    resumeActive: {
      type: "missed",
      frames: server.frames.resumeActive.payload.frames as PicoFrame[],
      active: true,
    },
    resumeFinished: {
      type: "missed",
      frames: server.frames.resumeFinished.payload.frames as PicoFrame[],
      active: false,
    },
    attachments: {
      type: "text",
      id: "srv-7",
      content: "вот файлы",
      attachments: [
        {
          url: "/pico/media/srv-5",
          filename: "photo.png",
          contentType: "image/png",
          kind: "image",
        },
        {
          url: "/pico/media/srv-6",
          filename: "report.pdf",
          contentType: "application/pdf",
          kind: "file",
        },
      ],
    },
    messageDelete: { type: "deleted", id: "srv-7" },
  };

  it("в примерах нет кадров без проверки", () => {
    expect(Object.keys(expected).sort()).toEqual(Object.keys(server.frames).sort());
  });

  it.each(Object.entries(expected))("%s", (name, event) => {
    expect(parsePicoFrame(frames[name])).toEqual(event);
  });

  it("message.history — то же, что turn.resume", () => {
    const history = { ...frames.resumeFinished, type: "message.history" };
    expect(parsePicoFrame(history)).toEqual(expected.resumeFinished);
  });

  it("расход токенов шага доходит как есть", () => {
    const step = { ...frames.toolCalls, payload: { ...frames.toolCalls.payload, usage } };
    expect(parsePicoFrame(step)).toMatchObject({ type: "step", usage });
  });

  it("кадр без payload или с чужим типом не ломает разбор", () => {
    expect(parsePicoFrame({})).toEqual({ type: "other" });
    expect(parsePicoFrame({ type: "message.create" })).toMatchObject({ type: "text", id: "" });
    expect(parsePicoFrame({ type: "message.create", payload: { kind: "новый" } })).toEqual({
      type: "other",
    });
    expect(parsePicoFrame({ type: "turn.resume" })).toEqual({
      type: "missed",
      frames: [],
      active: false,
    });
  });
});

describe("записанный ход целиком", () => {
  /** Сокет, который открывается сам, а кадры получает из примеров. */
  class RecordedSocket {
    static all: RecordedSocket[] = [];
    readyState = 0;
    private readonly listeners: Array<[string, (ev: unknown) => void]> = [];

    constructor() {
      RecordedSocket.all.push(this);
      setTimeout(() => {
        this.readyState = 1;
        this.emit("open");
      }, 0);
    }
    addEventListener(type: string, listener: (ev: unknown) => void): void {
      this.listeners.push([type, listener]);
    }
    removeEventListener(): void {}
    send(): void {}
    close(): void {
      this.readyState = 3;
    }
    emit(type: string, ev: unknown = {}): void {
      for (const [kind, listener] of this.listeners) if (kind === type) listener(ev);
    }
    play(...names: Array<keyof typeof server.frames>): void {
      for (const name of names) this.emit("message", { data: JSON.stringify(frames[name]) });
    }
  }

  function start() {
    RecordedSocket.all = [];
    const steps: string[] = [];
    const deltas: string[] = [];
    const ev: TransportEvents = {
      onMessage: (m) => steps.push(m.content),
      onUpdate: (_id, content) => steps.push(content),
      onDelta: (_id, chunk) => deltas.push(chunk),
    };
    const agent = { address: "wss://pico.test", config: {} } as Agent;
    const reply = makePicoTransport(RecordedSocket as unknown as PicoSocketCtor).send(
      {
        agent,
        apiKey: "test-token",
        sessionId: "ses-1",
        message: "привет",
        history: [],
        signal: new AbortController().signal,
      },
      ev,
    );
    return { reply, steps, deltas };
  }

  const answer = { reply: "Привет", serverId: "srv-4", model: "gpt-5.4" };
  const allSteps = ["думаю", "думаю дальше", "Читаю README.md"];

  it("живой поток даёт шаги и ответ", async () => {
    const { reply, steps, deltas } = start();
    await vi.advanceTimersByTimeAsync(1);
    RecordedSocket.all[0].play(
      "typingStart",
      "placeholder",
      "thoughtCreate",
      "thoughtUpdate",
      "toolCalls",
      "answerCreate",
      "answerUpdate",
      "typingStop",
    );
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(reply).resolves.toEqual(answer);
    expect(steps).toEqual(allSteps);
    expect(deltas).toEqual(["При", "вет"]);
  });

  it("обрыв посреди хода: догон не теряет ответ и не задваивает шаги", async () => {
    const { reply, steps, deltas } = start();
    await vi.advanceTimersByTimeAsync(1);
    RecordedSocket.all[0].play("typingStart", "placeholder", "thoughtCreate");
    RecordedSocket.all[0].emit("close");
    await vi.advanceTimersByTimeAsync(600);
    expect(RecordedSocket.all).toHaveLength(2);
    RecordedSocket.all[1].play("resumeFinished");
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(reply).resolves.toEqual(answer);
    // Уже показанная мысль приходит обновлением, а не вторым сообщением.
    expect(steps).toEqual(["думаю", ...allSteps]);
    expect(deltas).toEqual(["При", "вет"]);
  });
});
