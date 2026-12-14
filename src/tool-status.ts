import { latestArtifacts } from "./artifacts";
import { getToolDefinition } from "./tool-definitions";
import { effectiveCacheRoot, effectiveConfigRoot, getWindowsCzkawkaVersion, resolveWorkingBinaries } from "./czkawka";
import { toToolResult } from "./runtime";
import type { AnyObj, CzkawkaPluginConfig } from "./types";
import { pluginId } from "./plugin-meta";

export async function executeToolStatus(cfg: CzkawkaPluginConfig, params: AnyObj = {}) {
  const def = getToolDefinition("czkawka_cli_plugin_status");
  const working = resolveWorkingBinaries(cfg, { checkVideoDeps: true });
  const winCzk = getWindowsCzkawkaVersion(cfg);
  const cacheRootEffective = effectiveCacheRoot(cfg);
  const configRootEffective = effectiveConfigRoot(cfg);
  const latest = latestArtifacts(cfg.outputRoot);
  const includeRawPaths = !!params.includeRawPaths;
  const slim = (p: string | null) => (includeRawPaths ? p : p?.split(/[/\\]/).pop() || null);
  return {
    ok: true,
    tool: def.name,
    pluginId,
    configured: {
      outputRoot: cfg.outputRoot,
      windowsCzkawkaCliPath: cfg.windowsCzkawkaCliPath ?? null,
      cacheRoot: cfg.cacheRoot ?? null,
      configRoot: cfg.configRoot ?? null,
      defaultThreads: cfg.defaultThreads,
      defaultHashType: cfg.defaultHashType,
      defaultSimilarVideoTolerance: cfg.defaultSimilarVideoTolerance,
      defaultSimilarVideoScanDuration: cfg.defaultSimilarVideoScanDuration,
      defaultSimilarVideoSkipForwardAmount: cfg.defaultSimilarVideoSkipForwardAmount,
      defaultSimilarVideoCropDetect: cfg.defaultSimilarVideoCropDetect,
    },
    resolved: {
      czkawkaCliPath: working.czkawkaCli.path,
      windowsCzkawkaCliPath: winCzk.path,
      windowsCzkawkaCliVersion: winCzk.ok ? winCzk.version : null,
      windowsCzkawkaCliOk: winCzk.ok,
      ffmpegPath: working.ffmpeg.path,
      ffprobePath: working.ffprobe.path,
      cacheRootEffective,
      configRootEffective,
      outputRoot: cfg.outputRoot,
    },
    artifactsLatest: {
      dupHash: { raw: slim(latest.dupHash.raw), normalized: slim(latest.dupHash.normalized) },
      similarVideo: { raw: slim(latest.similarVideo.raw), normalized: slim(latest.similarVideo.normalized) },
      manifest: slim(latest.manifest),
    },
  };
}

export function registerToolStatus(api: any, getCfg: (api: any) => CzkawkaPluginConfig) {
  const def = getToolDefinition("czkawka_cli_plugin_status");
  api.registerTool({
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    async execute(_id: string, params: AnyObj) {
      return toToolResult(await executeToolStatus(getCfg(api), params));
    },
  });
}
