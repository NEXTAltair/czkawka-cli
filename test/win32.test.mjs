import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, "..");

async function loadCzkawkaModule() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-unit-"));
  const outfile = path.join(tmpDir, "czkawka.mjs");
  await build({
    entryPoints: [path.join(ROOT_DIR, "src", "czkawka.ts")],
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

test("win32 keeps Windows paths native and does not trigger WSL pwsh bridge", async () => {
  const { mod, cleanup } = await loadCzkawkaModule();
  try {
    assert.equal(mod.toCzkawkaFsPath("C:\\Users\\altair\\Videos", "win32"), "C:\\Users\\altair\\Videos");
    assert.equal(mod.toCzkawkaFsPath("D:/Media/Clips", "win32"), "D:\\Media\\Clips");
    assert.equal(mod.toCzkawkaFsPath("/mnt/e/Archive", "win32"), "E:\\Archive");

    assert.equal(mod.shouldUseWindowsCliForPaths(["C:\\Users\\altair\\Videos"], "win32"), false);
    assert.equal(mod.shouldUseWindowsCliForPaths(["/mnt/c/Users/altair"], "win32"), false);

    assert.equal(mod.toCzkawkaFsPath("C:\\Users\\altair\\Videos", "linux"), "/mnt/c/Users/altair/Videos");
    assert.equal(mod.shouldUseWindowsCliForPaths(["C:\\Users\\altair\\Videos"], "linux"), true);
    assert.equal(mod.shouldUseWindowsCliForPaths(["/mnt/d/Videos"], "linux"), true);
    assert.equal(mod.shouldUseWindowsCliForPaths(["/home/altair/videos"], "linux"), false);
  } finally {
    cleanup();
  }
});

test("resolveBinaries on win32 honors czkawkaCliPath and falls back to windowsCzkawkaCliPath", async () => {
  const { mod, cleanup } = await loadCzkawkaModule();
  try {
    const withExplicit = mod.resolveBinaries(
      {
        czkawkaCliPath: "C:\\tools\\czkawka_cli.exe",
        windowsCzkawkaCliPath: "C:\\tools\\windows_czkawka_cli.exe",
        outputRoot: "C:\\out",
        defaultThreads: 4,
        defaultHashType: "BLAKE3",
        defaultSimilarVideoTolerance: 4,
        defaultSimilarVideoScanDuration: 10,
        defaultSimilarVideoSkipForwardAmount: 15,
        defaultSimilarVideoCropDetect: "letterbox",
      },
      "win32",
    );
    assert.equal(withExplicit.czkawkaCliPath, "C:\\tools\\czkawka_cli.exe");

    const withWinFallback = mod.resolveBinaries(
      {
        windowsCzkawkaCliPath: "C:\\tools\\windows_czkawka_cli.exe",
        outputRoot: "C:\\out",
        defaultThreads: 4,
        defaultHashType: "BLAKE3",
        defaultSimilarVideoTolerance: 4,
        defaultSimilarVideoScanDuration: 10,
        defaultSimilarVideoSkipForwardAmount: 15,
        defaultSimilarVideoCropDetect: "letterbox",
      },
      "win32",
    );
    assert.equal(withWinFallback.czkawkaCliPath, "C:\\tools\\windows_czkawka_cli.exe");
  } finally {
    cleanup();
  }
});
