import fs from "node:fs";
import { resolveConfig } from "./config";
import type { AnyObj, CzkawkaPluginConfig } from "./types";

function parseOptionalInt(value: string | undefined): number | undefined {
  if (!value || !value.trim()) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

function parseConfigArgPath(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--config" && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith("--config=")) {
      return arg.slice("--config=".length);
    }
  }
  return undefined;
}

export function loadConfigFromEnvAndArgs(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): CzkawkaPluginConfig {
  let raw: AnyObj = {};

  const configPath = parseConfigArgPath(argv) || env.CZKAWKA_CLI_CONFIG_PATH;
  if (configPath && configPath.trim()) {
    const parsed = JSON.parse(fs.readFileSync(configPath.trim(), "utf-8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      raw = { ...raw, ...parsed };
    }
  }

  if (env.CZKAWKA_CLI_CONFIG_JSON && env.CZKAWKA_CLI_CONFIG_JSON.trim()) {
    const parsed = JSON.parse(env.CZKAWKA_CLI_CONFIG_JSON);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      raw = { ...raw, ...parsed };
    }
  }

  const envOverrides: AnyObj = {
    czkawkaCliPath: env.CZKAWKA_CLI_PATH,
    windowsCzkawkaCliPath: env.CZKAWKA_WINDOWS_CLI_PATH,
    ffmpegPath: env.CZKAWKA_FFMPEG_PATH,
    ffprobePath: env.CZKAWKA_FFPROBE_PATH,
    cacheRoot: env.CZKAWKA_CACHE_PATH,
    configRoot: env.CZKAWKA_CONFIG_PATH,
    outputRoot: env.CZKAWKA_OUTPUT_ROOT,
    defaultThreads: parseOptionalInt(env.CZKAWKA_DEFAULT_THREADS),
    defaultHashType: env.CZKAWKA_DEFAULT_HASH_TYPE,
    defaultSimilarVideoTolerance: parseOptionalInt(env.CZKAWKA_DEFAULT_SIMILAR_VIDEO_TOLERANCE),
    defaultSimilarVideoScanDuration: parseOptionalInt(env.CZKAWKA_DEFAULT_SIMILAR_VIDEO_SCAN_DURATION),
    defaultSimilarVideoSkipForwardAmount: parseOptionalInt(env.CZKAWKA_DEFAULT_SIMILAR_VIDEO_SKIP_FORWARD_AMOUNT),
    defaultSimilarVideoCropDetect: env.CZKAWKA_DEFAULT_SIMILAR_VIDEO_CROP_DETECT,
  };

  for (const [k, v] of Object.entries(envOverrides)) {
    if (v !== undefined && v !== "") {
      raw[k] = v;
    }
  }

  return resolveConfig(raw);
}
