import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildCzkawkaEnv, findAllExecutablesOnPath, findExecutableOnPath, normalizeExtensionsForCzkawka, resolveExecutable, runCmd, runCmdViaPwsh } from "./runtime";
import type { AnyObj, CmdResult, CzkawkaPluginConfig, CropDetect, HashType } from "./types";

export function effectiveCacheRoot(cfg: CzkawkaPluginConfig, override?: string): string {
  return path.resolve(override || cfg.cacheRoot || process.env.CZKAWKA_CACHE_PATH || requireDefault("cache"));
}

export function effectiveConfigRoot(cfg: CzkawkaPluginConfig, override?: string): string {
  return path.resolve(override || cfg.configRoot || process.env.CZKAWKA_CONFIG_PATH || requireDefault("config"));
}

function requireDefault(kind: "cache" | "config"): string {
  // defer to runtime defaults without import cycle via dynamic require-equivalent is not available in ESM.
  // fallback heuristic matches runtime helpers.
  const home = process.env.HOME || process.env.USERPROFILE || ".";
  if (process.platform === "win32") {
    if (kind === "cache") return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "czkawka", "cache");
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "czkawka");
  }
  return kind === "cache" ? path.join(home, ".cache", "czkawka") : path.join(home, ".config", "czkawka");
}

export function resolveBinaries(cfg: CzkawkaPluginConfig, platform: NodeJS.Platform = process.platform) {
  let czkawkaCliPath: string | null;
  if (platform === "win32") {
    czkawkaCliPath =
      cfg.czkawkaCliPath?.trim() ||
      cfg.windowsCzkawkaCliPath?.trim() ||
      findExecutableOnPath("czkawka_cli") ||
      findExecutableOnPath("windows_czkawka_cli") ||
      "czkawka_cli";
  } else {
    czkawkaCliPath = resolveExecutable(cfg.czkawkaCliPath, "czkawka_cli");
  }
  return {
    czkawkaCliPath,
    ffmpegPath: resolveExecutable(cfg.ffmpegPath, "ffmpeg"),
    ffprobePath: resolveExecutable(cfg.ffprobePath, "ffprobe"),
  };
}

export type FailedBinaryCandidate = {
  path: string;
  code: number;
  reason: string;
};

export type VerifiedBinaryResult = {
  ok: boolean;
  version: string;
  path: string | null;
  stderr: string;
  stdout: string;
  code: number;
  fallbackUsed: boolean;
  failedCandidates: FailedBinaryCandidate[];
};

export function resolveExecutableCandidates(opts: {
  configuredPath?: string;
  fallbackNames: string[];
  pathVar?: string;
  platform?: NodeJS.Platform;
}): string[] {
  if (opts.configuredPath && opts.configuredPath.trim()) {
    return [opts.configuredPath.trim()];
  }
  const platform = opts.platform ?? process.platform;
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const name of opts.fallbackNames) {
    for (const p of findAllExecutablesOnPath(name, { pathVar: opts.pathVar, platform })) {
      const key = platform === "win32" ? p.toLowerCase() : p;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(p);
    }
  }
  if (!candidates.length && opts.fallbackNames.length) {
    candidates.push(opts.fallbackNames[0]);
  }
  return candidates;
}

export function getVersion(pathOrCmd: string | null, args: string[] = ["--version"], env?: NodeJS.ProcessEnv): {
  ok: boolean;
  version: string;
  path: string | null;
  stderr: string;
  stdout: string;
  code: number;
} {
  if (!pathOrCmd) return { ok: false, version: "", path: null, stderr: "not configured", stdout: "", code: 1 };
  const r = runCmd(pathOrCmd, args, { env, timeoutMs: 15000 });
  const line = (r.stdout || r.stderr).split(/\r?\n/).find((s) => s.trim()) || "";
  return { ok: r.ok, version: line.trim(), path: pathOrCmd, stderr: r.stderr.trim(), stdout: r.stdout.trim(), code: r.code };
}

export function resolveVerifiedBinary(opts: {
  configuredPath?: string;
  fallbackNames: string[];
  versionArgs: string[];
  env?: NodeJS.ProcessEnv;
  pathVar?: string;
  platform?: NodeJS.Platform;
}): VerifiedBinaryResult {
  const candidates = resolveExecutableCandidates({
    configuredPath: opts.configuredPath,
    fallbackNames: opts.fallbackNames,
    pathVar: opts.pathVar,
    platform: opts.platform,
  });
  const failedCandidates: FailedBinaryCandidate[] = [];
  let firstFailure: ReturnType<typeof getVersion> | null = null;

  for (const candidate of candidates) {
    const v = getVersion(candidate, opts.versionArgs, opts.env);
    if (v.ok) {
      return {
        ...v,
        fallbackUsed: failedCandidates.length > 0,
        failedCandidates,
      };
    }
    if (!firstFailure) firstFailure = v;
    const reason = v.stderr || v.stdout || `exited with code ${v.code}`;
    failedCandidates.push({
      path: candidate,
      code: v.code,
      reason,
    });
  }

  return {
    ok: false,
    version: firstFailure?.version ?? "",
    path: firstFailure?.path ?? candidates[0] ?? null,
    stderr: firstFailure?.stderr ?? "binary not available",
    stdout: firstFailure?.stdout ?? "",
    code: firstFailure?.code ?? 1,
    fallbackUsed: false,
    failedCandidates,
  };
}

export function resolveWorkingBinaries(
  cfg: CzkawkaPluginConfig,
  opts?: { checkVideoDeps?: boolean; platform?: NodeJS.Platform; pathVar?: string },
) {
  const platform = opts?.platform ?? process.platform;
  const checkVideoDeps = opts?.checkVideoDeps !== false;
  const czkawkaCli = resolveVerifiedBinary({
    configuredPath: cfg.czkawkaCliPath?.trim() || (platform === "win32" ? cfg.windowsCzkawkaCliPath?.trim() : undefined),
    fallbackNames: platform === "win32" ? ["czkawka_cli", "windows_czkawka_cli"] : ["czkawka_cli"],
    versionArgs: ["--version"],
    platform,
    pathVar: opts?.pathVar,
  });

  const skippedResult = (fallbackPath: string | null): VerifiedBinaryResult => ({
    ok: true,
    version: "skipped",
    path: fallbackPath,
    stderr: "",
    stdout: "",
    code: 0,
    fallbackUsed: false,
    failedCandidates: [],
  });

  const ffmpeg = checkVideoDeps
    ? resolveVerifiedBinary({
        configuredPath: cfg.ffmpegPath,
        fallbackNames: ["ffmpeg"],
        versionArgs: ["-version"],
        platform,
        pathVar: opts?.pathVar,
      })
    : skippedResult(resolveExecutable(cfg.ffmpegPath, "ffmpeg"));

  const ffprobe = checkVideoDeps
    ? resolveVerifiedBinary({
        configuredPath: cfg.ffprobePath,
        fallbackNames: ["ffprobe"],
        versionArgs: ["-version"],
        platform,
        pathVar: opts?.pathVar,
      })
    : skippedResult(resolveExecutable(cfg.ffprobePath, "ffprobe"));

  return { czkawkaCli, ffmpeg, ffprobe };
}

export function getWindowsCzkawkaVersion(
  cfg: CzkawkaPluginConfig,
  args: string[] = ["--version"],
  platform: NodeJS.Platform = process.platform,
): {
  ok: boolean;
  version: string;
  path: string;
  stderr: string;
  stdout: string;
} {
  if (platform === "win32") {
    const cmd =
      cfg.windowsCzkawkaCliPath?.trim() ||
      resolveBinaries(cfg, platform).czkawkaCliPath ||
      "czkawka_cli";
    const v = getVersion(cmd, args);
    return { ...v, path: v.path || cmd };
  }
  const cmd = cfg.windowsCzkawkaCliPath || "windows_czkawka_cli";
  const r = runCmdViaPwsh(cmd, args, { timeoutMs: 15000 });
  const line = (r.stdout || r.stderr).split(/\r?\n/).find((s) => s.trim()) || "";
  return { ok: r.ok, version: line.trim(), path: cmd, stderr: r.stderr.trim(), stdout: r.stdout.trim() };
}

function pushRepeated(args: string[], flag: string, values?: string[]) {
  for (const v of values || []) {
    if (typeof v === "string" && v.trim()) args.push(flag, v.trim());
  }
}

export function buildDupHashArgs(input: {
  directories: string[];
  referenceDirectories?: string[];
  allowedExtensions?: string[];
  excludedDirectories?: string[];
  excludedItems?: string[];
  hashType: HashType;
  threads: number;
  useCache: boolean;
  minFileSizeBytes: number;
  rawJsonPath: string;
}) {
  const args: string[] = ["dup", "--search-method", "HASH", "--hash-type", input.hashType];
  pushRepeated(args, "--directories", input.directories);
  pushRepeated(args, "--reference-directories", input.referenceDirectories);
  pushRepeated(args, "--excluded-directories", input.excludedDirectories);
  pushRepeated(args, "--excluded-items", input.excludedItems);
  pushRepeated(args, "--allowed-extensions", normalizeExtensionsForCzkawka(input.allowedExtensions));
  args.push("--thread-number", String(input.threads));
  args.push("--minimal-file-size", String(Math.max(0, input.minFileSizeBytes)));
  if (!input.useCache) args.push("--disable-cache");
  args.push("--compact-file-to-save", input.rawJsonPath);
  return args;
}

export function buildSimilarVideoArgs(input: {
  directories: string[];
  referenceDirectories?: string[];
  allowedExtensions?: string[];
  excludedDirectories?: string[];
  excludedItems?: string[];
  tolerance: number;
  scanDuration: number;
  skipForwardAmount: number;
  cropDetect: CropDetect;
  threads: number;
  useCache: boolean;
  rawJsonPath: string;
}) {
  const args: string[] = [
    "video",
    "--tolerance",
    String(input.tolerance),
    "--scan-duration",
    String(input.scanDuration),
    "--skip-forward-amount",
    String(input.skipForwardAmount),
    "--crop-detect",
    input.cropDetect,
  ];
  pushRepeated(args, "--directories", input.directories);
  pushRepeated(args, "--reference-directories", input.referenceDirectories);
  pushRepeated(args, "--excluded-directories", input.excludedDirectories);
  pushRepeated(args, "--excluded-items", input.excludedItems);
  pushRepeated(args, "--allowed-extensions", normalizeExtensionsForCzkawka(input.allowedExtensions));
  args.push("--thread-number", String(input.threads));
  if (!input.useCache) args.push("--disable-cache");
  args.push("--compact-file-to-save", input.rawJsonPath);
  return args;
}

export function runCzkawkaCli(opts: {
  cfg: CzkawkaPluginConfig;
  cacheRootEffective: string;
  configRootEffective: string;
  args: string[];
  useWindowsCli?: boolean;
}): { result: CmdResult; binaries: ReturnType<typeof resolveBinaries>; env: NodeJS.ProcessEnv } {
  const binaries = resolveBinaries(opts.cfg);

  if (opts.useWindowsCli && process.platform !== "win32") {
    const cmd = opts.cfg.windowsCzkawkaCliPath || "windows_czkawka_cli";
    const winArgs = [...opts.args, "-W"].map((arg) =>
      arg.startsWith("/") ? wslPathToWindowsCliPath(arg) : arg,
    );
    const result = runCmdViaPwsh(cmd, winArgs, { timeoutMs: 60 * 60 * 1000 });
    // exit 11 = "results found" (documented czkawka exit code, not a crash)
    if (result.code === 11) result.ok = true;
    return { result, binaries, env: process.env as NodeJS.ProcessEnv };
  }

  const working = resolveWorkingBinaries(opts.cfg, { checkVideoDeps: opts.args[0] === "video" });
  const effectiveBinaries = {
    czkawkaCliPath: working.czkawkaCli.path || binaries.czkawkaCliPath,
    ffmpegPath: working.ffmpeg.path || binaries.ffmpegPath,
    ffprobePath: working.ffprobe.path || binaries.ffprobePath,
  };

  const env = buildCzkawkaEnv({
    cacheRootEffective: opts.cacheRootEffective,
    configRootEffective: opts.configRootEffective,
    ffmpegPath: effectiveBinaries.ffmpegPath || undefined,
    ffprobePath: effectiveBinaries.ffprobePath || undefined,
  });
  const cmd = effectiveBinaries.czkawkaCliPath || "czkawka_cli";
  const result = runCmd(cmd, opts.args, { env, timeoutMs: 60 * 60 * 1000 });
  // czkawka exit code 11 = "duplicates found" (intentional, not a crash)
  if (result.code === 11) result.ok = true;
  return { result, binaries: effectiveBinaries, env };
}

export function loadRawJsonIfExists(filePath: string | null): { ok: boolean; data: unknown | null; error?: string } {
  if (!filePath) return { ok: false, data: null, error: "raw_json_path_missing" };
  if (!fs.existsSync(filePath)) return { ok: false, data: null, error: `raw_json_not_found: ${filePath}` };
  try {
    const txt = fs.readFileSync(filePath, "utf-8");
    return { ok: true, data: JSON.parse(txt) };
  } catch (e: any) {
    return { ok: false, data: null, error: `raw_json_parse_failed: ${String(e?.message || e)}` };
  }
}

export function normalizePathArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
}

export function normalizeFsPathArray(v: unknown, platform: NodeJS.Platform = process.platform): string[] {
  return normalizePathArray(v).map((p) => toCzkawkaFsPath(p, platform));
}

export function normalizeWindowsPathArray(v: unknown): string[] {
  return normalizePathArray(v).map(toWindowsCzkawkaPath);
}

export function toCzkawkaFsPath(input: string, platform: NodeJS.Platform = process.platform): string {
  const s = String(input || "").trim();
  if (!s) return s;
  if (platform === "win32") {
    return toWindowsCzkawkaPath(s);
  }
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(s);
  if (!m) return s;
  const drive = m[1].toLowerCase();
  const rest = (m[2] || "").replace(/\\/g, "/").replace(/^\/+/, "");
  return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
}

export function isWindowsStylePath(p: string): boolean {
  return /^[A-Za-z]:[\\\/]/.test(p);
}

export function isWslDriveMountPath(p: string): boolean {
  return /^\/mnt\/[A-Za-z](?:\/|$)/.test(String(p || ""));
}

export function shouldUseWindowsCliForPaths(paths: string[], platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32") return false;
  return paths.some((p) => isWindowsStylePath(p) || isWslDriveMountPath(p));
}

export function toWindowsCzkawkaPath(input: string): string {
  const s = String(input || "").trim();
  if (!s) return s;
  const win = /^([A-Za-z]):[\\/](.*)$/.exec(s);
  if (win) return `${win[1].toUpperCase()}:\\${(win[2] || "").replace(/[\\/]+/g, "\\")}`;
  const wsl = /^\/mnt\/([A-Za-z])(?:\/(.*))?$/.exec(s);
  if (wsl) return `${wsl[1].toUpperCase()}:\\${(wsl[2] || "").replace(/\//g, "\\")}`;
  return s;
}

function wslPathToWindowsCliPath(wslPath: string): string {
  if (isWslDriveMountPath(wslPath)) return toWindowsCzkawkaPath(wslPath);
  const distro = process.env.WSL_DISTRO_NAME || detectWslDistroName() || "Ubuntu-24.04";
  return `\\\\wsl.localhost\\${distro}${wslPath.replace(/\//g, "\\")}`;
}

function detectWslDistroName(): string | null {
  const candidates = ["/mnt/c/Windows/System32/wsl.exe", "wsl.exe"];
  for (const cmd of candidates) {
    try {
      const cp = spawnSync(cmd, ["-l", "-q"], {
        encoding: "buffer",
        timeout: 5000,
        maxBuffer: 1024 * 1024,
      });
      if (cp.status !== 0 || !cp.stdout?.length) continue;
      const decoded = cp.stdout.includes(0)
        ? cp.stdout.toString("utf16le")
        : cp.stdout.toString("utf8");
      const names = decoded
        .split(/\r?\n/)
        .map((s) => s.replace(/\0/g, "").trim().replace(/^\*\s*/, ""))
        .filter(Boolean)
        .filter((s) => !/^docker-desktop/i.test(s));
      const current = names.find((s) => /^Ubuntu-24\.04$/i.test(s));
      return current || names[0] || null;
    } catch {
      // try next candidate
    }
  }
  return null;
}
