/**
 * Артефакты локального проекта: сохранение, версии, чтение, zip и уборка
 * вместе с проектом. Серверная ветка проверяется в Go-тестах сервера.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/storage/db";
import { createProject, removeProject } from "./projects";
import {
  buildZip,
  listProjectArtifacts,
  readArtifact,
  saveArtifact,
  deleteArtifact,
  updateArtifactMeta,
} from "./artifacts";

describe("artifacts: локальный проект", () => {
  beforeEach(async () => {
    await closeDb();
  });

  it("сохраняет файл, поднимает версию при том же имени и читает содержимое", async () => {
    const project = await createProject("Отчёты");
    const first = await saveArtifact(project, {
      name: "отчёт.md",
      blob: new Blob(["первая версия"], { type: "text/markdown" }),
      origin: "message",
      sessionId: "s_1",
      messageId: "m_1",
    });
    expect(first.storage).toBe("local");
    expect(first.bytes).toBe(new Blob(["первая версия"]).size);
    expect(first.version).toBe(1);

    const second = await saveArtifact(project, {
      name: "отчёт.md",
      blob: new Blob(["вторая версия"], { type: "text/markdown" }),
    });
    expect(second.version).toBe(2);

    const list = await listProjectArtifacts(project);
    expect(list.items.map((item) => item.name)).toEqual(["отчёт.md", "отчёт.md"]);
    expect(list.stats?.projectCount).toBe(2);

    const blob = await readArtifact(project, second);
    expect(await blob.text()).toBe("вторая версия");
  });

  it("правит подпись и закрепление, удаляет файл", async () => {
    const project = await createProject("Правки");
    const artifact = await saveArtifact(project, {
      name: "смета.csv",
      blob: new Blob(["a,b\n1,2"], { type: "text/csv" }),
    });
    const updated = await updateArtifactMeta(project, artifact, {
      note: "итоговая",
      pinned: true,
    });
    expect(updated.note).toBe("итоговая");
    expect(updated.pinned).toBe(true);

    await deleteArtifact(project, updated);
    const list = await listProjectArtifacts(project);
    expect(list.items).toHaveLength(0);
    await expect(readArtifact(project, updated)).rejects.toThrow();
  });

  it("удаление проекта убирает его артефакты", async () => {
    const project = await createProject("Временный");
    const artifact = await saveArtifact(project, {
      name: "файл.txt",
      blob: new Blob(["данные"]),
    });
    await removeProject(project.id);
    await expect(readArtifact(project, artifact)).rejects.toThrow();
    const list = await listProjectArtifacts(project);
    expect(list.items).toHaveLength(0);
  });

  it("zip собирается без сжатия и содержит имена файлов", async () => {
    const zip = await buildZip([
      { name: "первый.md", blob: new Blob(["# раз"]) },
      { name: "второй.txt", blob: new Blob(["два"]) },
    ]);
    const bytes = new Uint8Array(await zip.arrayBuffer());
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("первый.md");
    expect(text).toContain("второй.txt");
  });
});
