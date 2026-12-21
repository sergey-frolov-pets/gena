import { describe, expect, it } from "vitest";
import { folderEntries, gitGraphSource, gitGraphTag, parentFolder } from "./project-folder";

describe("папка серверного проекта", () => {
  const files = ["notes/plan.txt", "notes/deep/todo.md", "src/main.go", "README.md"];

  it("в корне показывает папки раньше файлов", () => {
    expect(folderEntries(files, "")).toEqual([
      { name: "notes", path: "notes", kind: "dir" },
      { name: "src", path: "src", kind: "dir" },
      { name: "README.md", path: "README.md", kind: "file" },
    ]);
  });

  it("внутри папки показывает только её содержимое", () => {
    expect(folderEntries(files, "notes")).toEqual([
      { name: "deep", path: "notes/deep", kind: "dir" },
      { name: "plan.txt", path: "notes/plan.txt", kind: "file" },
    ]);
    expect(parentFolder("notes/deep")).toBe("notes");
    expect(parentFolder("notes")).toBe("");
  });

  it("диаграмма истории ставит старый коммит первым и чистит подпись", () => {
    expect(gitGraphTag('правка "Анны"\nи ещё')).toBe("правка Анны и ещё");
    const source = gitGraphSource([
      { rev: "bbbbbbb111", message: "каркас" },
      { rev: "aaaaaaa222", message: "черновик" },
    ]);
    expect(source).toBe(
      ['gitGraph', '  commit id: "aaaaaaa" tag: "черновик"', '  commit id: "bbbbbbb" tag: "каркас"'].join("\n"),
    );
  });
});
