import { closeTabs, launch, openTab, running, stopBrowser, targets } from "../browser";
import { connect, figma, inProgress, type Write } from "../cdp";
import { write } from "../fs";
import type {
  BrowserCloseResult,
  BrowserOpenResult,
  BrowserScreenshotResult,
  BrowserStopResult,
  BrowserTabsResult,
  DoctorResult,
  TabInfo,
} from "../result";
import { DEFAULT_WAIT_SECONDS, fileOf, inspect, target, usersAre, waitLog, type CommonFlags } from "../session";
import { Problem } from "../shared";
import { fileKeyOf, isFigmaFile } from "../target";

async function pageTabs(): Promise<TabInfo[]> {
  const list: TabInfo[] = [];

  for (const t of await targets()) {
    if (t.type !== "page") continue;
    list.push({ id: t.id, title: t.title, url: t.url, fileKey: fileKeyOf(t.url) ?? null });
  }

  return list;
}

/** Says what opening `url` did, and returns the warning for a file that `--new-window` left in the tab it was already open in. */
function reportOpened(url: string, reused: boolean, newWindow: boolean, say: (line: string) => void) {
  const fileKey = fileKeyOf(url) ?? null;
  say(
    `${reused ? "Focused existing tab" : `Opened${newWindow ? " in a new window" : ""}`} ${url}${fileKey ? ` (${fileKey})` : ""}`,
  );

  const warnings =
    reused && newWindow && fileKey
      ? [
          `${fileKey} is already open in a tab, so it stays there: write commands refuse a file open in two tabs. Close that tab first to give the file a window of its own.`,
        ]
      : [];

  for (const w of warnings) say(`! ${w}`);

  return { fileKey, warnings };
}

export async function runBrowserOpen(
  arg: string | undefined,
  newWindow: boolean,
  say: (line: string) => void,
): Promise<BrowserOpenResult> {
  if (newWindow && !arg) throw new Problem("--new-window opens a URL. Pass the one to open.");

  if (await running()) {
    if (arg) {
      const { target: tab, reused } = await openTab(arg, newWindow);

      if (isFigmaFile(arg)) {
        const s = await figma(tab);
        s.close();
      }

      const tabs = await pageTabs();
      const { fileKey, warnings } = reportOpened(arg, reused, newWindow, say);

      return {
        command: "browser open",
        ok: true,
        action: reused ? "focused" : "opened",
        browser: null,
        url: arg,
        fileKey,
        reused,
        tabs,
        warnings,
        files: [],
      };
    }

    const tabs = await pageTabs();
    say("The debugging browser is already running. Its tabs:");

    for (const t of tabs) say(`  ${t.title}  ${t.url}`);

    return {
      command: "browser open",
      ok: true,
      action: "running",
      browser: null,
      url: null,
      fileKey: null,
      reused: false,
      tabs,
      warnings: [],
      files: [],
    };
  }

  const url = arg ?? "https://www.figma.com/files";
  const browser = await launch(url);
  say(
    `Started ${browser}. Log in to Figma there if it asks, open the design file, then run: figwright doctor --file <its URL>`,
  );

  return {
    command: "browser open",
    ok: true,
    action: "started",
    browser,
    url,
    fileKey: fileKeyOf(url) ?? null,
    reused: false,
    tabs: [],
    warnings: [],
    files: [],
  };
}

export async function runBrowserStop(say: (line: string) => void): Promise<BrowserStopResult> {
  const stopped = await stopBrowser();
  say(stopped ? "Stopped the debugging browser." : "The debugging browser is not running.");

  return {
    command: "browser stop",
    ok: true,
    action: stopped ? "stopped" : "not-running",
    warnings: [],
    files: [],
  };
}

export async function runBrowserTabs(say: (line: string) => void): Promise<BrowserTabsResult> {
  const list = await pageTabs();
  const counts = new Map<string, number>();

  for (const tab of list) if (tab.fileKey) counts.set(tab.fileKey, (counts.get(tab.fileKey) ?? 0) + 1);
  const duplicates = [...counts].flatMap(([k, n]) => (n > 1 ? [k] : []));

  const warnings = duplicates.map(
    (k) =>
      `File ${k} is open in ${counts.get(k)} tabs. Run \`figwright browser close --duplicates\` before write commands.`,
  );

  for (const tab of list) say(`  ${tab.fileKey ? `${tab.fileKey}  ` : ""}${tab.title}  ${tab.url}`);

  for (const w of warnings) say(`! ${w}`);

  return { command: "browser tabs", ok: true, tabs: list, duplicates, warnings, files: [] };
}

export async function runBrowserClose(
  wanted: string | undefined,
  duplicates: boolean,
  say: (line: string) => void,
): Promise<BrowserCloseResult> {
  const closed = await closeTabs(wanted, duplicates);

  if (!closed.length) say("No duplicate tabs to close.");
  else for (const tab of closed) say(`Closed ${tab.fileKey ? `${tab.fileKey}  ` : ""}${tab.title}  ${tab.url}`);

  return { command: "browser close", ok: true, closed, warnings: [], files: [] };
}

export async function runBrowserScreenshot(
  out: string | undefined,
  flags: CommonFlags,
  say: (line: string) => void,
): Promise<BrowserScreenshotResult> {
  if (!out) throw new Problem("Name the PNG file to write, such as out/tab.png.");
  const wait = flags.wait === true;
  const tab = await target(flags, "browser screenshot", false);
  const s = await connect(tab);

  try {
    if (wait) await s.waitIdle(DEFAULT_WAIT_SECONDS, waitLog);
    await s.front();

    const { data } = await s.send<{ data: string }>("Page.captureScreenshot", { format: "png" });

    // The plugin API may be unavailable (for example, a view-only file), so fall back to the tab title.
    const status =
      (await s.evaluate("typeof figma")) === "object" ? await inspect(s, "status", null, false, false) : null;

    const file = fileOf(s, status?.file ?? s.target.title.replace(/ – Figma$/, ""));
    write(out, Buffer.from(data, "base64"));
    say(out);

    return { command: "browser screenshot", ok: true, file, page: status?.page ?? null, warnings: [], files: [out] };
  } finally {
    s.close();
  }
}

export async function runDoctor(
  version: string,
  flags: CommonFlags,
  say: (line: string) => void,
): Promise<DoctorResult> {
  const wait = flags.wait === true;
  const s = await figma(await target(flags, "doctor", false), wait, DEFAULT_WAIT_SECONDS, waitLog);

  const [status, currentWrite] = await Promise.all([
    inspect(s, "status"),
    s.evaluate<Write | null>("globalThis.figwrightWrite ?? null"),
  ]).finally(s.close);

  const file = fileOf(s, status.file);
  say(`✓ figwright      ${version}`);
  say(`✓ browser  attached to ${s.target.url}`);
  say(
    `✓ file     "${status.file}" (${status.editor}), key ${file.key}, ${status.pageCount} page${status.pageCount === 1 ? "" : "s"}, current page "${status.page.name}"`,
  );
  say(
    status.capabilities.write
      ? "✓ access   the plugin API is up, so this account can edit the file"
      : "· access   the plugin API is up read-only: Dev Mode cannot edit the file",
  );
  const can = Object.entries(status.capabilities).flatMap(([name, on]) => (on ? [name] : []));
  say(`· can      ${can.join(", ") || "nothing beyond reading"}`);

  if (status.me) say(`· account  ${status.me}`);

  const warnings = status.users?.length
    ? [`${usersAre(status.users)} in the file. Their edits can collide with a run.`]
    : [];

  if (warnings.length) say(`! people   ${warnings[0]}`);
  else if (!status.users) say("· people   this editor does not say who else is in the file");

  if (status.editor === "figma" && status.pageCount >= 3) {
    say(`· pages    ${status.pageCount} (Figma Starter allows 3; import run needs one spare page to stage its build)`);
  }

  const { owners } = status;
  say(
    owners.length
      ? `· built    ${owners.join(", ")}. An import run of the same name replaces that output only when it is unedited.`
      : "· built    nothing from figwright yet",
  );

  const writing = currentWrite && {
    command: currentWrite.command,
    seconds: Math.max(0, Math.round((Date.now() - currentWrite.started) / 1000)),
  };

  if (currentWrite) {
    warnings.push(
      `${inProgress(currentWrite)}, is still writing to this file. Wait for it to finish before the next write.`,
    );
    say(`! writing  ${warnings[warnings.length - 1]}`);
  } else say("· writing  no figwright write is in progress in this tab");

  return {
    command: "doctor",
    ok: true,
    version,
    browser: s.target.url,
    file,
    page: status.page,
    editor: status.editor,
    me: status.me,
    users: status.users,
    built: owners,
    writing,
    pageCount: status.pageCount,
    capabilities: status.capabilities,
    warnings,
    files: [],
  };
}
