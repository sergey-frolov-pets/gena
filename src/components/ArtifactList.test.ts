// @vitest-environment jsdom
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { closeDb, putArtifact, putArtifactBlob } from "@/storage/db";
import type { Project } from "@/domain/session";
import ArtifactList from "./ArtifactList.vue";

const DB_NAME = "gena";
const mounted: VueWrapper[] = [];

const project: Project = {
  id: "proj-md",
  name: "Notes",
  createdAt: 1,
  updatedAt: 1,
  sessionIds: [],
  serverId: "srv-missing",
  remoteId: "remote-md",
};

async function saveMarkdown(): Promise<void> {
  const text = "# Plan\n\nMarkdown artifact body.";
  const blob = new Blob([text], { type: "text/markdown" });
  await putArtifact({
    id: "a_md1",
    projectId: project.id,
    origin: "upload",
    name: "plan.md",
    kind: "text",
    mime: "text/markdown",
    bytes: blob.size,
    version: 1,
    createdAt: 1,
    storage: "local",
  });
  await putArtifactBlob({ id: "a_md1", blob, bytes: blob.size, sha256: "md" });
}

afterEach(async () => {
  while (mounted.length > 0) mounted.pop()?.unmount();
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("ArtifactList", () => {
  it("серверный проект открывает markdown-артефакт в просмотрщике", async () => {
    await saveMarkdown();
    const wrapper = mount(ArtifactList, { props: { project, canManage: true } });
    mounted.push(wrapper);
    await flushPromises();
    await expect.poll(() => wrapper.find(".art__open").exists()).toBe(true);
    await wrapper.get(".art__open").trigger("click");
    await expect.poll(() => wrapper.find(".doc-viewer").exists()).toBe(true);
    expect(wrapper.emitted("open-git")).toBeUndefined();
    expect(wrapper.find(".git-art").exists()).toBe(false);
  });
});
