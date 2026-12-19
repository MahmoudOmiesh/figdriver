import { InvalidArgument, Problem } from "./shared";

export type Target = {
  id: string;
  parentId?: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl: string;
};

const FIGMA_HOSTS = new Set(["www.figma.com", "figma.com"]);
const FIGMA_FILE_PATH = /^\/(design|file|board|slides|make|buzz|site)\//;
const NODE_ID = /^I?\d+:\d+(?:;I?\d+:\d+)*$/;

export function isFigmaFile(url: string) {
  const u = URL.parse(url);

  return u?.protocol === "https:" && FIGMA_HOSTS.has(u.host) && FIGMA_FILE_PATH.test(u.pathname);
}

export function isMakePreview(url: string) {
  const u = URL.parse(url);

  return u?.protocol === "https:" && u.host.endsWith(".figma.site");
}

export function fileKeyOf(url: string) {
  if (!isFigmaFile(url)) return undefined;
  const parts = new URL(url).pathname.split("/");

  return parts[3] === "branch" && parts[4] ? parts[4] : parts[2];
}

const keyOf = (typed: string) => (/^[A-Za-z0-9]+$/.test(typed) ? typed : fileKeyOf(typed));

export function parseFile(typed: string) {
  const key = keyOf(typed);

  if (!key)
    throw new InvalidArgument(
      `"${typed}" is neither a Figma file URL nor a file key. Pass the file's link, such as https://www.figma.com/design/<key>/<name>.`,
    );

  return key;
}

export function parseNodeId(input: string): string {
  const trimmed = input.trim();
  let raw = trimmed;

  if (isFigmaFile(trimmed)) {
    const param = URL.parse(trimmed)?.searchParams.get("node-id")?.trim();

    if (!param)
      throw new InvalidArgument(
        `Figma URL "${trimmed}" has no node-id query parameter. Copy a layer link or pass a node id such as 1:23.`,
      );
    raw = param;
  } else if (/^https?:\/\//i.test(trimmed)) {
    throw new InvalidArgument(
      `"${trimmed}" is not a Figma file URL. Pass a Figma layer link or a node id such as 1:23.`,
    );
  }

  const normalized = raw.replace(/(\d+)-(\d+)/g, "$1:$2");

  if (!NODE_ID.test(normalized))
    throw new InvalidArgument(
      `"${trimmed}" is not a valid Figma node id or layer URL. Pass an id like 1:23, 1-23, or a Figma URL with ?node-id=...`,
    );

  return normalized;
}

export function nodeRef(input: string, file?: string) {
  const trimmed = input.trim();

  if (/^https?:\/\//i.test(trimmed)) return nodeInFile(trimmed, file);
  const id = trimmed.replace(/(\d+)-(\d+)/g, "$1:$2");

  if (NODE_ID.test(id)) return id;

  if (!trimmed)
    throw new InvalidArgument('Pass a node id such as 1:23, a layer link, or a layer path such as "Settings / Team".');

  return trimmed;
}

export function nodeInFile(input: string, file?: string) {
  const id = parseNodeId(input);
  const linked = fileKeyOf(input.trim());

  if (linked && !file)
    throw new Problem("A write needs --file or FIGDRIVER_FILE even when the layer link includes a file key.", {
      code: "FILE_REQUIRED",
      next: "figdriver browser tabs --json",
    });

  if (linked && file && parseFile(file) !== linked)
    throw new Problem(`Layer URL belongs to file ${linked}. Use a layer and --file from the same file.`, {
      code: "FILE_MISMATCH",
      next: "figdriver doctor --json",
    });

  return id;
}

export function readFileTarget(flags: { file?: string; wait?: boolean }, links: readonly string[]) {
  let file = flags.file ?? process.env.FIGDRIVER_FILE;

  for (const link of links) {
    const key = fileKeyOf(link.trim());

    if (!key) continue;
    file ??= key;
    nodeInFile(link, file);
  }

  return { ...flags, file };
}

export function pickFile<T extends Pick<Target, "title" | "url">>(
  tabs: T[],
  key: string | undefined,
  command: string,
  writes: boolean,
): T {
  const files = tabs.filter((t) => isFigmaFile(t.url));
  const listing = files.map((t) => `  --file ${fileKeyOf(t.url)}  ${t.title.replace(/ – Figma$/, "")}`).join("\n");

  const open = files.length
    ? `Open files:\n${listing}`
    : "No Figma file is open in the debugging browser. Open the file to work on there.";

  if (key) {
    const matches = files.filter((t) => fileKeyOf(t.url) === key);

    if (writes && matches.length > 1) {
      throw new Problem(
        `The file ${key} is open in ${matches.length} tabs, and ${command} writes through one tab only, so a write through another would not see it. ` +
          `Close all but one of these tabs, then retry:\n${matches.map((t) => `  ${t.title}  ${t.url}`).join("\n")}`,
        { code: "DUPLICATE_TABS", next: "figdriver browser tabs --json" },
      );
    }

    if (matches.length) return matches[0];
    throw new Problem(`No open Figma file has the key ${key}. ${open}`, {
      code: "FILE_NOT_OPEN",
      next: "figdriver browser tabs --json",
    });
  }

  if (writes)
    throw new Problem(
      `${command} writes to a Figma file, so name it with --file <URL or key>, or set FIGDRIVER_FILE. ${open}`,
      { code: "FILE_REQUIRED", next: "figdriver browser tabs --json" },
    );

  if (files.length === 1) return files[0];
  throw new Problem(
    files.length
      ? `Several Figma files are open. Name one with --file <URL or key>, or set FIGDRIVER_FILE. ${open}`
      : open,
  );
}

export function pickCloseTargets<T extends Pick<Target, "id" | "title" | "url">>(
  tabs: T[],
  wanted: string | undefined,
  duplicates: boolean,
): T[] {
  if (duplicates) {
    const filterKey = wanted ? parseFile(wanted) : undefined;
    const seen = new Set<string>();
    const extras: T[] = [];

    for (const tab of tabs) {
      const key = fileKeyOf(tab.url);

      if (!key || (filterKey && key !== filterKey)) continue;

      if (seen.has(key)) extras.push(tab);
      else seen.add(key);
    }

    return extras;
  }

  if (!wanted) throw new Problem("Name a tab id, Figma URL, or file key to close, or pass --duplicates.");

  const byId = tabs.filter((t) => t.id === wanted);

  if (byId.length) return byId;

  const byUrl = tabs.filter((t) => t.url === wanted);

  if (byUrl.length) return byUrl;

  const key = keyOf(wanted);
  const byKey = key ? tabs.filter((t) => fileKeyOf(t.url) === key) : [];

  if (byKey.length) return byKey;

  const open = tabs.length
    ? `Open tabs:\n${tabs.map((t) => `  ${t.id}  ${fileKeyOf(t.url) ?? "-"}  ${t.title}`).join("\n")}`
    : "No tabs are open in the debugging browser.";

  throw new Problem(`No open tab matches "${wanted}". ${open}`);
}
