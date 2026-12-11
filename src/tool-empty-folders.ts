import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { toWindowsCzkawkaPath, shouldUseWindowsCliForPaths } from "./czkawka";
import { runWindowsPowerShell, toToolResult, writeJsonFile } from "./runtime";
import type { CzkawkaPluginConfig } from "./types";

const pathsSchema = { type: "array", minItems: 1, uniqueItems: true, items: { type: "string" } };
const scanIdPattern = "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$";
const manifest = (cfg: CzkawkaPluginConfig, id: string) =>
  path.join(cfg.outputRoot, "empty-folders", id, "candidates.json");

function windowsPaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("Expected a nonempty list of Windows paths");
  return value.map((p) => {
    if (typeof p !== "string" || !shouldUseWindowsCliForPaths([p]) || /[\x00-\x1f]/.test(p) || p.trim() !== p) {
      throw new Error("Use an absolute drive path (C:\\… or /mnt/c/…)");
    }
    const win = path.win32.resolve(toWindowsCzkawkaPath(p));
    if (/[<>:"|?*]/.test(win.slice(2)) || win.split("\\").some((part) => /[. ]$/.test(part))) {
      throw new Error("Invalid or ambiguous Windows path");
    }
    return win;
  });
}

function within(dir: string, root: string): boolean {
  const full = dir.toLowerCase();
  const base = root.toLowerCase();
  return full === base || full.startsWith(base.endsWith("\\") ? base : base + "\\");
}

function psData(value: unknown): string {
  const b64 = Buffer.from(JSON.stringify(value), "utf8").toString("base64");
  return `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')) | ConvertFrom-Json`;
}

const recycleScript = String.raw`
function Assert-PlainDirectory($dir) {
  $attrs = [IO.File]::GetAttributes($dir)
  if (!($attrs -band [IO.FileAttributes]::Directory) -or ($attrs -band [IO.FileAttributes]::ReparsePoint)) {
    throw "Not a plain directory: $dir"
  }
}
if (![Environment]::UserInteractive) { throw 'Windows recycle requires an interactive Windows session' }
$root = [IO.Path]::GetPathRoot($target)
if ($root -eq $target -or [IO.DriveInfo]::new($root).DriveType -ne [IO.DriveType]::Fixed) {
  throw 'Only folders on local fixed Windows drives can be recycled'
}
for ($parent = [IO.DirectoryInfo]::new($target); $null -ne $parent; $parent = $parent.Parent) {
  Assert-PlainDirectory $parent.FullName
}
$todo = [Collections.Generic.Stack[string]]::new()
$todo.Push($target)
while ($todo.Count -gt 0) {
  foreach ($child in [IO.Directory]::EnumerateFileSystemEntries($todo.Pop())) {
    Assert-PlainDirectory $child
    $todo.Push($child)
  }
}
# ALLOWUNDO requests recycling. WANTNUKEWARNING keeps Windows from silently
# falling back to permanent deletion if the drive cannot recycle the item.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CzkawkaRecycle {
  [StructLayout(LayoutKind.Sequential)]
  private struct FileOp {
    public IntPtr hwnd;
    public uint operation;
    public IntPtr from, to;
    public ushort flags;
    public int aborted;
    public IntPtr mappings, title;
  }
  [DllImport("shell32.dll", ExactSpelling = true)]
  private static extern int SHFileOperationW(ref FileOp request);
  public static void Run(string item) {
    if (item.Length >= 260) throw new ArgumentException("Path too long for Windows Shell recycling");
    IntPtr source = Marshal.StringToHGlobalUni(item + "\0");
    try {
      var request = new FileOp { operation = 3, from = source, flags = 0x4000 | 0x0040 | 0x0010 | 0x0400 | 0x0004 };
      int result = SHFileOperationW(ref request);
      if (result != 0 || request.aborted != 0)
        throw new InvalidOperationException("Windows recycle failed or was canceled: " + result);
    } finally { Marshal.FreeHGlobal(source); }
  }
}
'@
[CzkawkaRecycle]::Run($target)
if (Test-Path -LiteralPath $target) { throw 'Folder still exists after recycle request' }
`;

export function registerEmptyFolderTools(api: any, getCfg: (api: any) => CzkawkaPluginConfig) {
  function register(name: string, description: string, properties: Record<string, unknown>, required: string[],
    execute: (cfg: CzkawkaPluginConfig, params: any) => Record<string, unknown>) {
    api.registerTool({
      name, label: name, description,
      parameters: { type: "object", additionalProperties: false, properties, required },
      async execute(_id: string, params: any) {
        try { return toToolResult(execute(getCfg(api), params)); }
        catch (e) { return toToolResult({ ok: false, error: String(e) }); }
      },
    });
  }

  register("czkawka_cli_empty_folders_scan", "Scan Windows folders without deleting anything; save the candidate list and return its scanId.",
    { directories: pathsSchema, excludedDirectories: pathsSchema }, ["directories"], (cfg, params) => {
      const directories = windowsPaths(params.directories);
      const excluded = params.excludedDirectories === undefined ? [] : windowsPaths(params.excludedDirectories);
      const scanId = randomUUID();
      const manifestPath = manifest(cfg, scanId);
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true, mode: 0o700 });
      // Write CLI output on the Windows side, then return it through an ASCII-safe channel.
      const args = ["empty-folders", ...directories.flatMap(d => ["-d", d]), ...excluded.flatMap(d => ["-e", d]), "-W"];
      const result = runWindowsPowerShell(`
$ErrorActionPreference = 'Stop'
$data = ${psData({ command: cfg.windowsCzkawkaCliPath || "windows_czkawka_cli", args })}
$exe = $data.command
$cliArgs = @($data.args)
$out = [IO.Path]::GetTempFileName()
try {
  & $exe @cliArgs --compact-file-to-save $out | Out-Null
  if ($LASTEXITCODE -notin @(0, 11)) { throw "Czkawka returned $LASTEXITCODE" }
  [Convert]::ToBase64String([IO.File]::ReadAllBytes($out))
} finally {
  [IO.File]::Delete($out)
}
`, 60 * 60 * 1000);
      if (!result.ok) throw new Error(`Czkawka scan failed (${result.code}): ${result.stderr}`);
      const rawCandidates = JSON.parse(Buffer.from(result.stdout.trim(), "base64").toString("utf8"));
      if (!Array.isArray(rawCandidates)) throw new Error("Unexpected Czkawka empty-folders JSON");
      const candidates = rawCandidates.length === 0 ? [] : windowsPaths(rawCandidates);
      const allowed = candidates.filter(candidate => directories.some(root => within(candidate, root)) &&
        !excluded.some(root => within(candidate, root) || within(root, candidate)));
      const record = { scanId, directories, excludedDirectories: excluded, candidates: allowed,
        recyclableCandidates: allowed.filter(candidate => candidate !== path.win32.parse(candidate).root) };
      writeJsonFile(manifestPath, record);
      return { ok: true, scanId, manifestPath, candidateCount: allowed.length, preview: allowed.slice(0, 20), reviewRequired: true };
    });

  register("czkawka_cli_empty_folders_recycle", "After owner confirmation, recycle only explicitly selected paths from an empty-folder scan. Windows local fixed drives only.",
    { scanId: { type: "string", pattern: scanIdPattern }, paths: pathsSchema, confirm: { type: "boolean", const: true } },
    ["scanId", "paths", "confirm"], (cfg, params) => {
      if (params.confirm !== true) throw new Error("Explicit confirmation is required");
      if (typeof params.scanId !== "string" || !new RegExp(scanIdPattern).test(params.scanId)) throw new Error("Invalid scanId");
      const record = JSON.parse(fs.readFileSync(manifest(cfg, params.scanId), "utf8"));
      const targets = windowsPaths(params.paths);
      if (targets.some(p => p === path.win32.parse(p).root || !record.recyclableCandidates.includes(p))) {
        throw new Error("Every target must be a non-drive-root path from the scan's recyclableCandidates");
      }
      const results = [...new Set(targets)].map(target => {
        const result = runWindowsPowerShell(`$ErrorActionPreference = 'Stop'\n$target = ${psData(target)}\n${recycleScript}`, 60_000, true);
        return result.ok ? { target, recycled: true } : { target, recycled: false, exitCode: result.code, error: result.stderr };
      });
      return { ok: results.every(r => r.recycled), scanId: params.scanId, results };
    });
}
