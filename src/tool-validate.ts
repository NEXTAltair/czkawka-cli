import fs from "node:fs";
import { checkPathWritable, toToolResult } from "./runtime";
import { getToolDefinition } from "./tool-definitions";
import { effectiveCacheRoot, effectiveConfigRoot, getWindowsCzkawkaVersion, resolveWorkingBinaries } from "./czkawka";
import type { AnyObj, CzkawkaPluginConfig } from "./types";

function formatFallbackWarning(label: string, chosenPath: string | null, failed: Array<{ path: string; reason: string }>): string {
  const skipped = failed.map((f) => `${f.path} (${f.reason})`).join("; ");
  return `${label}: skipped failing candidate(s) [${skipped}], using ${chosenPath}`;
}

export async function executeToolValidate(cfg: CzkawkaPluginConfig, params: AnyObj = {}) {
  const def = getToolDefinition("czkawka_cli_validate");
  const cacheRootEffective = effectiveCacheRoot(cfg);
  const configRootEffective = effectiveConfigRoot(cfg);
  const checkVideoDeps = params.checkVideoDeps !== false;
  const checkWritablePaths = params.checkWritablePaths !== false;

  const { czkawkaCli: czk, ffmpeg: ffm, ffprobe: ffp } = resolveWorkingBinaries(cfg, { checkVideoDeps });
  const winCzk = getWindowsCzkawkaVersion(cfg);

  const cacheCheck = checkWritablePaths ? checkPathWritable(cacheRootEffective) : { exists: fs.existsSync(cacheRootEffective), writable: true, checkedPath: cacheRootEffective };
  const configCheck = checkWritablePaths ? checkPathWritable(configRootEffective) : { exists: fs.existsSync(configRootEffective), writable: true, checkedPath: configRootEffective };
  const outputCheck = checkWritablePaths ? checkPathWritable(cfg.outputRoot) : { exists: fs.existsSync(cfg.outputRoot), writable: true, checkedPath: cfg.outputRoot };

  const checks = {
    czkawkaCli: {
      ok: czk.ok,
      version: czk.version,
      path: czk.path,
      stderr: czk.stderr,
      fallbackUsed: czk.fallbackUsed,
      failedCandidates: czk.failedCandidates,
    },
    windowsCzkawkaCli: { ok: winCzk.ok, version: winCzk.version, path: winCzk.path, stderr: winCzk.stderr },
    ffmpeg: {
      ok: ffm.ok,
      version: ffm.version,
      path: ffm.path,
      stderr: ffm.stderr,
      skipped: !checkVideoDeps,
      fallbackUsed: ffm.fallbackUsed,
      failedCandidates: ffm.failedCandidates,
    },
    ffprobe: {
      ok: ffp.ok,
      version: ffp.version,
      path: ffp.path,
      stderr: ffp.stderr,
      skipped: !checkVideoDeps,
      fallbackUsed: ffp.fallbackUsed,
      failedCandidates: ffp.failedCandidates,
    },
    cacheRoot: { ok: cacheCheck.writable, path: cacheRootEffective, exists: cacheCheck.exists, writable: cacheCheck.writable, checkedPath: cacheCheck.checkedPath },
    configRoot: { ok: configCheck.writable, path: configRootEffective, exists: configCheck.exists, writable: configCheck.writable, checkedPath: configCheck.checkedPath },
    outputRoot: { ok: outputCheck.writable, path: cfg.outputRoot, exists: outputCheck.exists, writable: outputCheck.writable, checkedPath: outputCheck.checkedPath },
  };

  const errors: string[] = [];
  const warnings: string[] = [];
  if (!checks.czkawkaCli.ok) errors.push("czkawka_cli not available");
  if (checkVideoDeps && !checks.ffmpeg.ok) errors.push("ffmpeg not available");
  if (checkVideoDeps && !checks.ffprobe.ok) errors.push("ffprobe not available");
  if (checkWritablePaths && !checks.outputRoot.ok) errors.push("outputRoot not writable");
  if (checkWritablePaths && !checks.cacheRoot.ok) warnings.push("cacheRoot not writable (czkawka cache reuse may fail)");
  if (checkWritablePaths && !checks.configRoot.ok) warnings.push("configRoot not writable (czkawka config persistence may fail)");

  if (czk.fallbackUsed) warnings.push(formatFallbackWarning("czkawka_cli", czk.path, czk.failedCandidates));
  if (checkVideoDeps && ffm.fallbackUsed) warnings.push(formatFallbackWarning("ffmpeg", ffm.path, ffm.failedCandidates));
  if (checkVideoDeps && ffp.fallbackUsed) warnings.push(formatFallbackWarning("ffprobe", ffp.path, ffp.failedCandidates));

  return {
    ok: errors.length === 0,
    tool: def.name,
    checks,
    errors,
    warnings,
  };
}

export function registerToolValidate(api: any, getCfg: (api: any) => CzkawkaPluginConfig) {
  const def = getToolDefinition("czkawka_cli_validate");
  api.registerTool({
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    async execute(_id: string, params: AnyObj) {
      return toToolResult(await executeToolValidate(getCfg(api), params));
    },
  });
}
