import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import register from "../dist/index.js";

const exe = process.env.CZKAWKA_WINDOWS_EXE;
assert(exe, "Set CZKAWKA_WINDOWS_EXE to the Windows path of Czkawka CLI 12.0.1");
const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), "czkawka-ef-"));
const fixture = fs.mkdtempSync("/mnt/c/temp/czkawka-ef-");
const make = (name) => {
  const p = path.join(fixture, name);
  fs.mkdirSync(p, { recursive: true });
  return p;
};
const target = make("空 & [試験] 'ここ' ’/入れ子");
const keep = make("非空");
const excluded = make("除外");
const untouched = make("選択外");
const stale = make("後から非空");
fs.writeFileSync(path.join(keep, "残す.txt"), "keep");
const tools = new Map();
register({
  config: { plugins: { entries: { "czkawka-cli": { config: { outputRoot: artifactRoot, windowsCzkawkaCliPath: exe } } } } },
  on() {},
  registerGatewayMethod() {},
  registerTool(tool) { tools.set(tool.name, tool); },
});
const call = async (suffix, params) =>
  JSON.parse((await tools.get("czkawka_cli_empty_folders_" + suffix).execute("test", params)).content[0].text);
try {
  const scan = () => call("scan", { directories: [fixture], excludedDirectories: [excluded] });
  const first = await scan();
  assert(first.ok, JSON.stringify(first));
  const read = result => JSON.parse(fs.readFileSync(result.manifestPath, "utf8"));
  const manifest = read(first);
  assert.equal(manifest.candidates.length, 3);
  const selected = manifest.candidates.find(p => p.includes("空 & [試験]"));
  assert(selected?.endsWith("’"));
  const recycle = (paths, confirm = true) => call("recycle", { scanId: first.scanId, paths, confirm });
  assert.equal((await recycle([selected], false)).ok, false);
  const rejected = await recycle([selected, excluded]);
  assert.equal(rejected.ok, false);
  assert(fs.existsSync(target));
  fs.writeFileSync(path.join(stale, "new.txt"), "new");
  const stalePath = manifest.candidates.find(p => p.endsWith("後から非空"));
  const staleResult = await recycle([stalePath]);
  assert.equal(staleResult.ok, false);
  assert(fs.existsSync(path.join(stale, "new.txt")));
  const done = await recycle([selected]);
  assert(done.ok, JSON.stringify(done));
  assert(!fs.existsSync(path.dirname(target)));
  const encodedDir = Buffer.from(path.win32.dirname(selected), "utf8").toString("base64");
  const encodedName = Buffer.from(path.win32.basename(selected), "utf8").toString("base64");
  const recycleReadback = `
$dir = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedDir}'))
$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedName}'))
$bin = (New-Object -ComObject Shell.Application).NameSpace(10)
foreach ($item in $bin.Items()) {
  if ($item.Name -ceq $name -and $item.ExtendedProperty('System.Recycle.DeletedFrom') -eq $dir) { exit 0 }
}
throw 'Test folder was not found in the Windows Recycle Bin'
`;
  execFileSync("/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe",
    ["-NoProfile", "-EncodedCommand", Buffer.from(recycleReadback, "utf16le").toString("base64")],
    { timeout: 30000, stdio: "pipe" });
  assert(fs.existsSync(path.join(keep, "残す.txt")));
  assert(fs.existsSync(excluded));
  assert(fs.existsSync(untouched));
  const after = await scan();
  assert(after.ok, JSON.stringify(after));
  assert.equal(read(after).candidates.length, 1);
  assert(read(after).candidates[0].endsWith("選択外"));
  console.log(JSON.stringify({ first, recycled: done.results, recycleBinReadback: true, after, artifactRoot }, null, 2));
} finally {
  fs.rmSync(fixture, { recursive: true, force: true }); // Only the mkdtemp fixture.
}
