// VS Code 확장 (PRD 16.3 2차): 화면은 CSP 아래서 돈다 → HTML 안 style 속성을 쓰지 않는다. .vsix가 필요한 파일을 다 담는다
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..", "vscode-extension");

test("패널 화면: 인라인 style·인라인 스크립트 없이, 정해진 메시지만 보낸다", () => {
  const js = readFileSync(join(dir, "media", "panel.js"), "utf8");
  assert.ok(!/style="/.test(js));
  const kinds = [...js.matchAll(/postMessage\(\{ type: "([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(kinds)].sort(), ["file", "new", "permission", "ready", "send", "start"]);
  const ext = readFileSync(join(dir, "extension.js"), "utf8");
  assert.match(ext, /default-src 'none'/);
  assert.match(ext, /script-src 'nonce-/);
});

test(".vsix: 매니페스트와 확장 파일", () => {
  const out = execFileSync(process.execPath, [join(dir, "pack.mjs")], { encoding: "utf8" }).trim();
  const list = execFileSync("unzip", ["-Z1", out], { encoding: "utf8" }).split("\n");
  for (const f of ["extension.vsixmanifest", "[Content_Types].xml", "extension/package.json", "extension/extension.js", "extension/media/panel.js", "extension/media/panel.css", "extension/media/activity.png", "extension/LICENSE.txt"]) assert.ok(list.includes(f), f);
});
