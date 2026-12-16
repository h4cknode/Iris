/**
 * The machine Iris runs on. The few things that differ between macOS, Linux and Windows are all
 * here: the shell a command runs in, how a program is started and ended with all it started, the
 * names an extension's program may have, how a page is opened, how its person is asked something
 * on the screen and how a service is announced on the local network. Nothing else in Iris asks
 * which system it is on. `iris.ts` hands this to the blocks that start programs.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { Host } from "./types.ts";

// Never handed to a program Iris starts: the credentials Iris itself runs on.
const WITHHELD = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

// Before a command in PowerShell: no progress bars among the output, what it prints and what it
// writes to a file in UTF-8, and no colour codes in its errors.
const LEAD =
  "$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);" +
  "$PSDefaultParameterValues['*:Encoding']='utf8';if($PSStyle){$PSStyle.OutputRendering='PlainText'}";
// The question is read from the environment: what a stranger on the network calls itself is never
// part of a program.
const WINDOWS_ASKS =
  "Add-Type -AssemblyName PresentationFramework;" +
  "[System.Windows.MessageBox]::Show($env:IRIS_TEXT,$env:IRIS_TITLE,'YesNo','Warning','No')";
// The same on macOS, where it is handed over as arguments.
const MAC_ASKS = `on run argv
  try
    activate
  end try
  set said to display dialog (item 2 of argv) with title (item 1 of argv) ¬
    buttons {item 4 of argv, item 3 of argv} default button 1 with icon caution
  if button returned of said is item 3 of argv then return "yes"
  return "no"
end run`;
// Runs a program until this one's own input closes, so that it never outlives who asked for it.
const WHILE_HELD = '"$@" < /dev/null & held=$!; cat > /dev/null; kill $held';

// After it: PowerShell ends with the exit code of the last thing that ran, as sh does.
const TAIL = "if(-not $?){if($LASTEXITCODE){exit $LASTEXITCODE};exit 1};exit 0";

/** The machine this process runs on. */
export const host: Host = hostFor(process.platform);

/**
 * What Iris asks of a machine of this kind. `has` says whether a program can be found: on Windows
 * PowerShell 7 is used where it is installed, and the one every Windows has where it is not.
 */
export function hostFor(platform: string, has: (program: string) => boolean = onPath): Host {
  if (platform !== "win32") {
    return {
      shell: "sh",
      // Errors join the output in the order they were printed.
      command: (line) => ["/bin/sh", "-c", `exec 2>&1\n${line}`],
      // A process group of its own, which is ended as one.
      apart: { detached: true },
      end(pid) {
        try {
          if (pid !== undefined) {
            process.kill(-pid, "SIGKILL");
          }
        } catch {
          // It had already ended.
        }
      },
      programs: ["run"],
      starts: (file) => [file],
      commandOf: (pid) => spawnSync("ps", ["-o", "command=", "-p", String(pid)]).stdout.toString().trim(),
      interrupt(pid) {
        try {
          process.kill(pid, "SIGINT");
        } catch {
          // Gone already.
        }
      },
      open: (url) => browse([platform === "darwin" ? "open" : "xdg-open", url]),
      name: () => platform === "darwin" ? macName() : plainName(),
      async confirm({ title, text, yes, no }, signal) {
        if (platform === "darwin") {
          const said = await told(["/usr/bin/osascript", "-e", MAC_ASKS, title, text, yes, no], signal);
          return said.out === "yes" ? true : said.out === "no" ? false : null;
        }
        // Without a screen these programs fail as they do for a no: it is asked first.
        if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return null;
        const zenity = ["zenity", "--question", "--no-markup", "--default-cancel", "--title", title,
          "--text", text, "--ok-label", yes, "--cancel-label", no];
        const kdialog = ["kdialog", "--title", title, "--yes-label", yes, "--no-label", no, "--yesno", text];
        const ask = has("zenity") ? zenity : has("kdialog") ? kdialog : null;
        if (ask === null) return null;
        const { code } = await told(ask, signal);
        return code === 0 ? true : code === 1 ? false : null;
      },
      announce({ name, type, port, facts }) {
        const said = Object.entries(facts).map(([key, value]) => `${key}=${value}`);
        const held = (args: string[]): string[] => ["/bin/sh", "-c", WHILE_HELD, "iris", ...args];
        if (platform === "darwin") return held(["/usr/bin/dns-sd", "-R", name, type, "local", String(port), ...said]);
        // Avahi is what announces on Linux. It is not on every machine.
        if (!has("avahi-publish-service")) return null;
        return held(["avahi-publish-service", name, type, String(port), ...said]);
      },
    };
  }
  const seven = has("pwsh.exe");
  const powershell = seven ? "pwsh.exe" : "powershell.exe";
  const flags = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
  return {
    shell: seven ? "PowerShell 7" : "Windows PowerShell 5.1",
    // As one argument, so that its errors come as plain text; given encoded they come as XML.
    command: (line) => [powershell, ...flags, `${LEAD}\n${line}\n${TAIL}`],
    apart: { windowsHide: true },
    end(pid) {
      if (pid !== undefined) {
        // The process and every process it started, by the tree Windows keeps of them. Not waited
        // for: whoever started the process hears of its end from the process itself.
        const args = ["/T", "/F", "/PID", String(pid)];
        spawn("taskkill", args, { windowsHide: true, stdio: "ignore" }).on("error", () => {});
      }
    },
    programs: ["run.exe", "run.cmd", "run.bat"],
    // Windows starts a program file by itself, and a batch file only through its command prompt.
    starts: (file) => (/\.(cmd|bat)$/i.test(file) ? ["cmd.exe", "/d", "/s", "/c", file] : [file]),
    commandOf(pid) {
      const ask = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`;
      const said = spawnSync("powershell.exe", [...flags, ask], { windowsHide: true });
      return said.stdout.toString().trim();
    },
    interrupt: () => {},
    // Not `start`: it would take the & of an address for the end of the command.
    open: (url) => browse(["rundll32.exe", "url.dll,FileProtocolHandler", url]),
    name: plainName,
    async confirm({ title, text }, signal) {
      // The buttons are the system's own, in its language.
      const env = { IRIS_TITLE: title, IRIS_TEXT: text };
      const { out } = await told(["powershell.exe", "-NoLogo", "-NoProfile", "-Command", WINDOWS_ASKS], signal, env);
      return out === "Yes" ? true : out === "No" ? false : null;
    },
    // Windows has no program of its own that announces a service: its address is typed instead.
    announce: () => null,
  };
}

// A declaration, not a constant: `host` above is made while this file is still being read, and on
// Windows it takes this function itself rather than calling it later.
function plainName(): string {
  return hostname().split(".")[0] || "computer";
}

function macName(): string {
  return spawnSync("/usr/sbin/scutil", ["--get", "ComputerName"]).stdout?.toString().trim() || plainName();
}

// Run a program that asks the person something, and take what it prints and how it ended. One that
// is not there, or is stopped by `signal`, answers nothing.
function told([program = "", ...args]: string[], signal: AbortSignal,
  more: Record<string, string> = {}): Promise<{ out: string; code: number | null }> {
  return new Promise((resolve) => {
    let out = "";
    const env = { ...process.env, ...more };
    const child = spawn(program, args, { env, signal, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    child.stdout.on("data", (piece) => { out += String(piece); });
    child.once("error", () => resolve({ out: "", code: null }));
    child.once("close", (code) => resolve({ out: out.trim(), code }));
  });
}

// Whether a program is in one of the folders the system looks for programs in.
function onPath(program: string): boolean {
  const folders = (process.env.PATH ?? "").split(delimiter);
  return folders.some((folder) => folder !== "" && existsSync(join(folder, program)));
}

// Ask the system to open a page with the program that opens pages. A sign-in goes on in the
// browser and tells the page what to do next, so nothing is waited for, and nothing but a web page
// is opened. The credentials Iris runs on are not handed on.
function browse([program = "", ...args]: string[]): void {
  if (!/^https?:\/\/[^\s\u0000-\u001f\u007f]+$/.test(args.at(-1) ?? "")) {
    return;
  }
  const env = { ...process.env };
  for (const name of WITHHELD) {
    delete env[name];
  }
  try {
    const child = spawn(program, args, { env, detached: true, windowsHide: true, stdio: "ignore" });
    // A machine with no browser has no such program: the address is on the screen to be copied.
    child.on("error", () => {});
    child.unref();
  } catch {
    // The same: nothing could be started.
  }
}

// Launch a short-lived copy through Launch Services so privacy decisions belong to Iris.app.
export function macSettings(args: string[], bundle?: string): string {
  if (process.platform !== "darwin") throw new Error("This command requires macOS and Iris.app.");
  const app = bundle ? resolve(bundle) : join(homedir(), "Applications", "Iris.app");
  const info = spawnSync("/usr/bin/plutil", ["-extract", "IrisSettingsProtocol", "raw", join(app, "Contents/Info.plist")]);
  if (info.stdout?.toString().trim() !== "1") throw new Error("Build the current Iris.app with sh apps/macos/build.sh or set IRIS_APP.");
  const dir = mkdtempSync(join(tmpdir(), "iris-settings-"));
  const out = join(dir, "stdout");
  try {
    const launch = spawnSync("/usr/bin/open", ["-n", "-g", "-W", "--stdout", out, "-a", app, "--args", "--settings", ...args]);
    if (launch.error) throw launch.error;
    // A fast settings read can finish before open -W starts waiting for the app.
    const reply = existsSync(out) ? readFileSync(out, "utf8").trim() : "";
    if (!reply) throw new Error(launch.stderr.toString().trim() || "Iris.app returned no result.");
    const result = JSON.parse(reply) as { result?: string; error?: string };
    if (result.error || !result.result) throw new Error(result.error || "Iris.app returned no result.");
    return result.result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
