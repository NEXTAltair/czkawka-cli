import { TOOL_DEFINITIONS } from "./tool-definitions";
import { executeToolStatus } from "./tool-status";
import { executeToolValidate } from "./tool-validate";
import { executeToolCacheInfo } from "./tool-cache-info";
import { executeToolDupHashScan } from "./tool-dup-hash-scan";
import { executeToolSimilarVideoScan } from "./tool-similar-video-scan";
import type { AnyObj, CzkawkaPluginConfig } from "./types";

export { TOOL_DEFINITIONS };

export type ToolExecutor = (cfg: CzkawkaPluginConfig, params?: AnyObj) => Promise<Record<string, unknown>>;

const TOOL_EXECUTORS: Record<string, ToolExecutor> = {
  czkawka_cli_plugin_status: executeToolStatus,
  czkawka_cli_validate: executeToolValidate,
  czkawka_cli_cache_info: executeToolCacheInfo,
  czkawka_cli_dup_hash_scan: executeToolDupHashScan,
  czkawka_cli_similar_video_scan: executeToolSimilarVideoScan,
};

export function hasTool(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_EXECUTORS, name);
}

export async function executeTool(
  name: string,
  cfg: CzkawkaPluginConfig,
  params: AnyObj = {},
): Promise<Record<string, unknown>> {
  const executor = TOOL_EXECUTORS[name];
  if (!executor) {
    throw new Error(`Unknown tool: ${name}`);
  }
  return executor(cfg, params);
}
