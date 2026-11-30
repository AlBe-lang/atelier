// S2 첫 시험: ACP(Gemini CLI `--acp`)와 실제로 주고받아 모양을 확인하고 기록한다.
// 사용법: node test/spikes/s2-acp.ts <작업폴더> <기록파일> [init | run | resume <sessionId>]
// - init: initialize + session/new만 (토큰 안 씀)
// - run: 짧은 요청 2번 (파일 만들기 허용, 명령 실행 거부)
// - resume: 새 프로세스에서 session/load 후 1번
// 실행 명령은 S2_CMD (기본: gemini --acp --approval-mode default)
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";

const [cwd, outFile, mode = "init", resumeId] = process.argv.slice(2);
const cmd = (process.env.S2_CMD || "gemini --acp --approval-mode default").split(" ");
const log: unknown[] = [];
const proc = spawn(cmd[0], cmd.slice(1), { cwd, stdio: ["pipe", "pipe", "pipe"] });
proc.stderr.on("data", (d) => log.push({ stderr: String(d).slice(0, 2000) }));
let nextId = 1;
const pending = new Map<number, (m: any) => void>();
const send = (o: unknown) => { log.push({ out: o }); proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...(o as object) }) + "\n"); };
const call = (method: string, params: unknown) => new Promise<any>((ok) => { const id = nextId++; pending.set(id, ok); send({ id, method, params }); });

createInterface({ input: proc.stdout }).on("line", (line) => {
  let m: any; try { m = JSON.parse(line); } catch { log.push({ raw: line }); return; }
  log.push({ in: m });
  if (m.id !== undefined && m.method === undefined) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
  if (m.id !== undefined && m.method === "session/request_permission") {
    const kind = m.params?.toolCall?.kind;
    const allow = kind === "edit";   // 파일 바꾸기는 허용, 명령 실행은 거부
    const opt = (m.params.options || []).find((o: any) => o.kind === (allow ? "allow_once" : "reject_once"));
    send({ id: m.id, result: { outcome: opt ? { outcome: "selected", optionId: opt.optionId } : { outcome: "cancelled" } } });
    return;
  }
  if (m.id !== undefined && m.method) send({ id: m.id, error: { code: -32601, message: "not supported" } });
});

const finish = (code = 0) => { writeFileSync(outFile, JSON.stringify(log, null, 1)); proc.stdin.end(); proc.kill(); setTimeout(() => process.exit(code), 300); };
setTimeout(() => { log.push({ timeout: true }); finish(1); }, 180_000);

(async () => {
  const init = await call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
  console.log("initialize:", JSON.stringify(init).slice(0, 600));
  let sessionId: string;
  if (mode === "resume") {
    const r = await call("session/load", { sessionId: resumeId, cwd, mcpServers: [] });
    console.log("load:", JSON.stringify(r).slice(0, 300));
    sessionId = resumeId;
    const p = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: "방금 만든 파일 이름만 한 단어로 답해 줘." }] });
    console.log("prompt:", JSON.stringify(p).slice(0, 300));
    return finish();
  }
  const s = await call("session/new", { cwd, mcpServers: [] });
  console.log("session/new:", JSON.stringify(s).slice(0, 600));
  sessionId = s.result?.sessionId;
  if (mode === "init") return finish();
  if (process.env.S2_MODEL) console.log("set_model:", JSON.stringify(await call("session/set_model", { sessionId, modelId: process.env.S2_MODEL })).slice(0, 200));
  let p = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: "한국어로 아주 짧게 답해. 이 폴더에 hello.txt 파일을 만들고 내용은 '안녕' 한 단어만 써 줘. 다른 일은 하지 마." }] });
  console.log("prompt1:", JSON.stringify(p).slice(0, 300));
  p = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: "터미널에서 ls 명령을 실행해서 파일 목록을 보여 줘." }] });
  console.log("prompt2:", JSON.stringify(p).slice(0, 300));
  console.log("sessionId:", sessionId);
  finish();
})();
