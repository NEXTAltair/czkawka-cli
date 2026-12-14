import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, "..");
const MCP_ENTRY = path.join(ROOT_DIR, "dist", "mcp.js");

function writeExecutableScript(filePath, body) {
  fs.writeFileSync(filePath, body, { encoding: "utf-8", mode: 0o755 });
  fs.chmodSync(filePath, 0o755);
}

async function loadModule(relPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-mod-"));
  const outfile = path.join(tmpDir, "mod.mjs");
  await build({
    entryPoints: [path.join(ROOT_DIR, relPath)],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    outfile,
  });
  const mod = await import(pathToFileURL(outfile).href);
  return {
    mod,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

function callMcpTool(toolName, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_ENTRY], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf-8");
    child.stderr.setEncoding("utf-8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      const responses = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      resolve({ code, responses, stderr });
    });

    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: args } })}\n`);
    child.stdin.end();
  });
}

test("resolveVerifiedBinary falls back to next working PATH candidate and records failure diagnostics", async () => {
  const { mod, cleanup } = await loadModule("src/czkawka.ts");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-fallback-"));
  const badDir = path.join(tmpDir, "bad-first");
  const goodDir = path.join(tmpDir, "good-second");
  fs.mkdirSync(badDir, { recursive: true });
  fs.mkdirSync(goodDir, { recursive: true });

  const badFfmpeg = path.join(badDir, "ffmpeg");
  const goodFfmpeg = path.join(goodDir, "ffmpeg");
  writeExecutableScript(badFfmpeg, "#!/bin/sh\necho 'Access is denied' >&2\nexit 126\n");
  writeExecutableScript(goodFfmpeg, "#!/bin/sh\necho 'ffmpeg version 7.1-good'\nexit 0\n");

  try {
    const res = mod.resolveVerifiedBinary({
      fallbackNames: ["ffmpeg"],
      versionArgs: ["-version"],
      pathVar: `${badDir}${path.delimiter}${goodDir}`,
    });

    assert.equal(res.ok, true);
    assert.equal(res.path, goodFfmpeg);
    assert.equal(res.version, "ffmpeg version 7.1-good");
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.failedCandidates.length, 1);
    assert.equal(res.failedCandidates[0].path, badFfmpeg);
    assert.equal(res.failedCandidates[0].code, 126);
    assert.match(res.failedCandidates[0].reason, /Access is denied/);
  } finally {
    cleanup();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("czkawka_cli_validate via MCP falls back across PATH candidates and reports warnings", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-validate-fallback-"));
  const badDir = path.join(tmpDir, "windowsapps-sim");
  const goodDir = path.join(tmpDir, "winget-sim");
  const outDir = path.join(tmpDir, "out");
  const cacheDir = path.join(tmpDir, "cache");
  const cfgDir = path.join(tmpDir, "cfg");
  fs.mkdirSync(badDir, { recursive: true });
  fs.mkdirSync(goodDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(cfgDir, { recursive: true });

  const badFfmpeg = path.join(badDir, "ffmpeg");
  const badFfprobe = path.join(badDir, "ffprobe");
  const goodFfmpeg = path.join(goodDir, "ffmpeg");
  const goodFfprobe = path.join(goodDir, "ffprobe");
  const goodCzkawka = path.join(goodDir, "czkawka_cli");

  writeExecutableScript(badFfmpeg, "#!/bin/sh\necho 'permission denied: WindowsApps alias' >&2\nexit 126\n");
  writeExecutableScript(badFfprobe, "#!/bin/sh\necho 'permission denied: WindowsApps alias' >&2\nexit 126\n");
  writeExecutableScript(goodFfmpeg, "#!/bin/sh\necho 'ffmpeg version 7.1'\nexit 0\n");
  writeExecutableScript(goodFfprobe, "#!/bin/sh\necho 'ffprobe version 7.1'\nexit 0\n");
  writeExecutableScript(goodCzkawka, "#!/bin/sh\necho 'czkawka_cli 9.0.0'\nexit 0\n");

  try {
    const { code, responses, stderr } = await callMcpTool(
      "czkawka_cli_validate",
      { checkVideoDeps: true, checkWritablePaths: true },
      {
        PATH: `${badDir}${path.delimiter}${goodDir}${path.delimiter}${process.env.PATH || ""}`,
        CZKAWKA_OUTPUT_ROOT: outDir,
        CZKAWKA_CACHE_PATH: cacheDir,
        CZKAWKA_CONFIG_PATH: cfgDir,
      },
    );

    assert.equal(code, 0);
    assert.equal(stderr, "");
    const callRes = responses.find((r) => r.id === 2).result;
    assert.equal(callRes.isError, false);

    const payload = JSON.parse(callRes.content[0].text);
    assert.equal(payload.ok, true);
    assert.equal(payload.checks.ffmpeg.ok, true);
    assert.equal(payload.checks.ffmpeg.path, goodFfmpeg);
    assert.equal(payload.checks.ffmpeg.fallbackUsed, true);
    assert.equal(payload.checks.ffmpeg.failedCandidates.length, 1);
    assert.equal(payload.checks.ffmpeg.failedCandidates[0].path, badFfmpeg);
    assert.match(payload.checks.ffmpeg.failedCandidates[0].reason, /WindowsApps alias/);

    assert.equal(payload.checks.ffprobe.ok, true);
    assert.equal(payload.checks.ffprobe.path, goodFfprobe);
    assert.equal(payload.checks.ffprobe.fallbackUsed, true);
    assert.equal(payload.checks.ffprobe.failedCandidates.length, 1);
    assert.equal(payload.checks.ffprobe.failedCandidates[0].path, badFfprobe);

    assert.ok(payload.warnings.some((w) => w.includes("ffmpeg: skipped failing candidate")));
    assert.ok(payload.warnings.some((w) => w.includes("ffprobe: skipped failing candidate")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("prependPathDirs preserves case-insensitive Path key instead of duplicating PATH", async () => {
  const { mod, cleanup } = await loadModule("src/runtime.ts");
  try {
    const updated = mod.prependPathDirs(
      { Path: "/existing/dir" },
      ["/good/bin/ffmpeg"],
    );
    assert.equal(updated.PATH, undefined);
    assert.equal(updated.Path, `/good/bin${path.delimiter}/existing/dir`);
  } finally {
    cleanup();
  }
});
