import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TEST_DIR, "..");
const MCP_ENTRY = path.join(ROOT_DIR, "dist", "mcp.js");
const OPENCLAW_ENTRY = path.join(ROOT_DIR, "dist", "index.js");

function runMcpSession(requests, { args = [], env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_ENTRY, ...args], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf-8");
    child.stderr.setEncoding("utf-8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const responses = lines.map((l) => JSON.parse(l));
      resolve({ code, responses, stderr });
    });

    for (const req of requests) {
      const line = typeof req === "string" ? req : JSON.stringify(req);
      child.stdin.write(`${line}\n`);
    }
    child.stdin.end();
  });
}

test("OpenClaw plugin entry registers all manifest tools and executes status", async () => {
  const { default: register } = await import(OPENCLAW_ENTRY);
  const tools = new Map();
  const hooks = new Map();
  const methods = new Map();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-openclaw-test-"));
  try {
    const api = {
      config: {
        plugins: {
          entries: {
            "czkawka-cli": {
              config: {
                outputRoot: tmpDir,
                defaultThreads: 3,
              },
            },
          },
        },
      },
      on(event, fn) {
        hooks.set(event, fn);
      },
      registerGatewayMethod(name, fn) {
        methods.set(name, fn);
      },
      registerTool(tool) {
        tools.set(tool.name, tool);
      },
    };

    register(api);

    const manifest = JSON.parse(fs.readFileSync(new URL("../openclaw.plugin.json", import.meta.url), "utf-8"));
    assert.equal(manifest.contracts.tools.length, 7);
    assert.deepEqual([...tools.keys()].sort(), [...manifest.contracts.tools].sort());
    assert.ok(hooks.has("before_tool_call"));
    assert.ok(methods.has("czkawka-cli.status"));

    const statusTool = tools.get("czkawka_cli_plugin_status");
    const res = await statusTool.execute("test-id", {});
    assert.equal(res.content[0].type, "text");
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.configured.outputRoot, tmpDir);
    assert.equal(parsed.configured.defaultThreads, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("MCP stdio server handles initialize, tools/list, tools/call, and errors", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-mcp-test-"));
  const cacheDir = path.join(tmpDir, "cache");
  const configFile = path.join(tmpDir, "config.json");
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, "cache_duplicate_blake3.bin"), "abc", "utf-8");
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      outputRoot: path.join(tmpDir, "out-from-file"),
      defaultThreads: 4,
      defaultHashType: "XXH3",
    }),
    "utf-8",
  );

  try {
    const outOverride = path.join(tmpDir, "out-from-env");
    const { code, responses, stderr } = await runMcpSession(
      [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "ping" },
        { jsonrpc: "2.0", id: 3, method: "tools/list" },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "czkawka_cli_plugin_status", arguments: {} } },
        { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "czkawka_cli_cache_info", arguments: { includeFiles: true } } },
        { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "czkawka_cli_dup_hash_scan", arguments: { directories: [] } } },
        { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "nonexistent_tool", arguments: {} } },
        { jsonrpc: "2.0", id: 8, method: "unknown/method" },
        "{not-json",
      ],
      {
        args: ["--config", configFile],
        env: {
          CZKAWKA_OUTPUT_ROOT: outOverride,
          CZKAWKA_CACHE_PATH: cacheDir,
        },
      },
    );

    assert.equal(code, 0);
    assert.equal(stderr, "");
    assert.equal(responses.length, 9);

    const byId = new Map(responses.filter((r) => r.id !== null).map((r) => [r.id, r]));

    assert.equal(byId.get(1).result.protocolVersion, "2025-03-26");
    assert.equal(byId.get(1).result.serverInfo.name, "czkawka-cli");
    assert.deepEqual(byId.get(2).result, {});

    const listed = byId.get(3).result.tools;
    assert.equal(listed.length, 5);
    assert.deepEqual(
      listed.map((t) => t.name),
      [
        "czkawka_cli_plugin_status",
        "czkawka_cli_validate",
        "czkawka_cli_cache_info",
        "czkawka_cli_dup_hash_scan",
        "czkawka_cli_similar_video_scan",
      ],
    );
    assert.ok(listed.every((t) => t.inputSchema && t.inputSchema.type === "object"));

    const statusRes = byId.get(4).result;
    assert.equal(statusRes.isError, false);
    const statusPayload = JSON.parse(statusRes.content[0].text);
    assert.equal(statusPayload.ok, true);
    assert.equal(statusPayload.configured.outputRoot, outOverride);
    assert.equal(statusPayload.configured.defaultThreads, 4);
    assert.equal(statusPayload.configured.defaultHashType, "XXH3");

    const cacheRes = byId.get(5).result;
    assert.equal(cacheRes.isError, false);
    const cachePayload = JSON.parse(cacheRes.content[0].text);
    assert.equal(cachePayload.cacheRoot, cacheDir);
    assert.equal(cachePayload.summary.fileCount, 1);
    assert.equal(cachePayload.cacheFiles[0].kindGuess, "duplicate_hash");

    const dupErrRes = byId.get(6).result;
    assert.equal(dupErrRes.isError, true);
    const dupErrPayload = JSON.parse(dupErrRes.content[0].text);
    assert.equal(dupErrPayload.ok, false);

    assert.equal(byId.get(7).error.code, -32602);
    assert.equal(byId.get(8).error.code, -32601);

    const parseErr = responses.find((r) => r.id === null);
    assert.equal(parseErr.error.code, -32700);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
