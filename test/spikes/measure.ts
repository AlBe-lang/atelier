// PRD 13장 성공 기준 3·5 재기 (가짜 에이전트·가짜 키체인·가짜 메신저, 진짜 홈·키체인은 안 건드림)
//   3. 메모리 300MB 이하, 실행 3초 이내
//   5. 일이 끝나면 10초 안에 알림 (화면 알림 = WS 'done', 메신저 = 서버가 보낸 요청)
// 실행: node test/spikes/measure.ts
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import WebSocket from "ws";
import { startServer } from "../../server/main.ts";

const root = mkdtempSync(join(tmpdir(), "atelier-measure-"));
const home = join(root, "home"), bin = join(root, "bin"), vault = join(root, "vault.json");
mkdirSync(join(home, "빵집"), { recursive: true }); mkdirSync(bin);
writeFileSync(join(bin, "security"), `#!${process.execPath}
const fs = require("fs"); const f = ${JSON.stringify(vault)};
const v = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
const a = process.argv.slice(2); const get = (k) => a[a.indexOf(k) + 1];
const key = get("-s") + "/" + get("-a");
if (a[0] === "add-generic-password") { v[key] = get("-w"); fs.writeFileSync(f, JSON.stringify(v)); process.exit(0); }
if (a[0] === "find-generic-password") { if (!(key in v)) process.exit(44); if (a.includes("-w")) console.log(v[key]); process.exit(0); }
if (a[0] === "delete-generic-password") { delete v[key]; fs.writeFileSync(f, JSON.stringify(v)); process.exit(0); }
process.exit(1);
`);
chmodSync(join(bin, "security"), 0o755);
writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, "..", "fake-agents", "fake-claude.ts")}" "$@"\n`);
chmodSync(join(bin, "claude"), 0o755);
const PATHENV = `${bin}:/usr/bin:/bin`;
const rssMB = (pid: number) => Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)]).toString().trim()) / 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ws(port: number, token: string) {
  const s = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `agentdesk_token=${token}`, origin: `http://127.0.0.1:${port}` } });
  const got: { at: number; m: any }[] = [];
  s.on("message", (m) => got.push({ at: performance.now(), m: JSON.parse(String(m)) }));
  const until = async (f: (m: any) => boolean, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { const h = got.find((g) => f(g.m)); if (h) return h; await sleep(5); } throw new Error("시간 초과: " + JSON.stringify(got.slice(-3).map((g) => g.m))); };
  return { s, got, until, open: new Promise((ok) => s.on("open", ok)), send: (o: unknown) => s.send(JSON.stringify(o)) };
}

// ---------- 3. 실행 시간·메모리 (실제 실행 파일 그대로) ----------
const PORT = 8797;
const t0 = performance.now();
const child = spawn(process.execPath, [join(import.meta.dirname, "..", "..", "bin", "agentdesk.ts"), "--port", String(PORT), "--no-open", "--home", home], { env: { ...process.env, PATH: PATHENV, HOME: home } });
let out = "";
const token = await new Promise<string>((ok, fail) => {
  child.stdout.on("data", (d) => { out += d; const m = out.match(/\?t=([A-Za-z0-9_-]+)/); if (m) ok(m[1]); });
  child.on("exit", () => fail(new Error(out)));
});
const startMs = performance.now() - t0;
await new Promise<void>((ok) => request({ host: "127.0.0.1", port: PORT, path: `/?t=${token}`, headers: { host: `127.0.0.1:${PORT}` } }, (r) => { r.resume(); r.on("end", ok); }).end());
await sleep(1000);
const idle = rssMB(child.pid!);
const c = ws(PORT, token); await c.open;
const PANES = 8;
for (let i = 0; i < PANES; i++) c.send({ t: "open", paneId: `p${i}`, agent: "claude", folder: "~/빵집" });
for (let i = 0; i < PANES; i++) await c.until((m) => m.t === "opened" && m.paneId === `p${i}`);
for (let round = 0; round < 5; round++) {
  for (let i = 0; i < PANES; i++) c.send({ t: "send", paneId: `p${i}`, text: `안녕 ${round}` });
  for (let i = 0; i < PANES; i++) await c.until((m) => m.t === "event" && m.paneId === `p${i}` && m.e.type === "status" && m.e.status === "done" && c.got.filter((g) => g.m.paneId === `p${i}` && g.m.e?.status === "done").length > round);
}
await sleep(500);
const busy = rssMB(child.pid!);
c.s.close(); child.kill("SIGTERM");

// ---------- 5. 끝남 → 알림까지 걸린 시간 ----------
const sentAt: number[] = [];
const fetchImpl = async (url: string) => { if (!url.endsWith("/getUpdates")) sentAt.push(performance.now()); return { ok: true, status: 200, json: async () => ({ ok: true, result: [{ message: { chat: { id: 1 } } }] }) }; };
const run = await startServer({ port: 0, token: "m", webDir: root, homeDir: home, dataDir: join(root, "data2"), pathEnv: PATHENV, fetchImpl: fetchImpl as any });
await new Promise<void>((ok) => { const d = JSON.stringify({ value: "123456789:AAH" + "x".repeat(32) }); const r = request({ host: "127.0.0.1", port: run.port, path: "/api/notify/telegram", method: "PUT", headers: { host: `127.0.0.1:${run.port}`, cookie: "agentdesk_token=m", origin: `http://127.0.0.1:${run.port}`, "content-type": "application/json" } }, (res) => { res.resume(); res.on("end", ok); }); r.write(d); r.end(); });
const w = ws(run.port, "m"); await w.open;
w.send({ t: "open", paneId: "n1", agent: "claude", folder: "~/빵집" }); await w.until((m) => m.t === "opened");
const screen: number[] = [], messenger: number[] = [];
for (let i = 0; i < 10; i++) {
  const doneBefore = w.got.filter((g) => g.m.e?.status === "done").length, sentBefore = sentAt.length;
  const s0 = performance.now();
  w.send({ t: "send", paneId: "n1", text: "안녕" });
  const done = await (async () => { while (w.got.filter((g) => g.m.e?.status === "done").length <= doneBefore) await sleep(2); return w.got.filter((g) => g.m.e?.status === "done").at(-1)!; })();
  while (sentAt.length <= sentBefore) await sleep(2);
  screen.push(done.at - s0); messenger.push(sentAt.at(-1)! - done.at);
}
w.s.close(); await run.close();

const avg = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
console.log(JSON.stringify({
  startMs: Math.round(startMs), idleMB: Math.round(idle), busyMB: Math.round(busy), panes: PANES, turns: PANES * 5,
  sendToDoneMs: { avg: avg(screen), max: Math.round(Math.max(...screen)) },
  doneToMessengerMs: { avg: avg(messenger), max: Math.round(Math.max(...messenger)) },
}, null, 2));
process.exit(0);
