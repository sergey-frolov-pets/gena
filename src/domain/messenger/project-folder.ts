/**
 * Дерево папки серверного проекта и текст диаграммы истории коммитов.
 * Пути приходят из git списком файлов; наружу из этого списка не выходим.
 */

export interface FolderEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
}

export interface GitCommitLabel {
  rev: string;
  message: string;
}

const SHORT_REV = /^[0-9a-f]{7}$/;
const GIT_TAG_LIMIT = 40;

/** Содержимое одной папки: сначала каталоги, затем файлы. */
export function folderEntries(files: string[], dir: string): FolderEntry[] {
  const prefix = dir ? dir.replace(/\/$/, "") + "/" : "";
  const dirs = new Set<string>();
  const entries: FolderEntry[] = [];
  for (const file of files) {
    if (prefix && !file.startsWith(prefix)) continue;
    const rest = prefix ? file.slice(prefix.length) : file;
    if (!rest || rest.includes("..")) continue;
    const slash = rest.indexOf("/");
    if (slash === -1) {
      entries.push({ name: rest, path: prefix + rest, kind: "file" });
      continue;
    }
    const name = rest.slice(0, slash);
    if (!name || dirs.has(name)) continue;
    dirs.add(name);
    entries.push({ name, path: prefix + name, kind: "dir" });
  }
  entries.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === "dir" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
  return entries;
}

/** Родительская папка. У корня родителя нет. */
export function parentFolder(dir: string): string {
  const cut = dir.lastIndexOf("/");
  return cut === -1 ? "" : dir.slice(0, cut);
}

/** Подпись коммита без кавычек и переводов строки: её читает mermaid. */
export function gitGraphTag(message: string): string {
  return message
    .replace(/["\r\n]/g, " ")
    .replace(/[^\p{L}\p{N} .,_+-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, GIT_TAG_LIMIT);
}

/**
 * Диаграмма истории. Журнал сервера идёт от нового коммита к старому,
 * mermaid рисует коммиты в порядке добавления, поэтому список разворачивается.
 */
export function gitGraphSource(commits: GitCommitLabel[]): string {
  const lines = ["gitGraph"];
  for (const commit of [...commits].reverse()) {
    const id = commit.rev.slice(0, 7).toLowerCase();
    if (!SHORT_REV.test(id)) continue;
    const tag = gitGraphTag(commit.message);
    lines.push(tag ? `  commit id: "${id}" tag: "${tag}"` : `  commit id: "${id}"`);
  }
  return lines.join("\n");
}
