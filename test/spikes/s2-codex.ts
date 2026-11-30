// S2 첫 시험: Codex app-server와 실제로 주고받아 모양을 확인하고 기록한다.
// 사용법: node test/spikes/s2-codex.ts <작업폴더> <기록파일> [models | run | resume <threadId>]
// - models: 연결·모델 목록만 (토큰 안 씀)
// - run: 짧은 요청 2번 (파일 만들기 허용, 명령 실행 거부)
// - resume: 새 프로세스에서 같은 대화 이어 가기 1번
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";

const [cwd, outFile, mode = "models", resumeId] = process.argv.slice(2);
const MODEL = process.env.S2_MODEL || undefined;
const log: unknown[] = [];
const EXTRA = (process.env.S2_ARGS || "").split(" ").filter(Boolean);
const AP = process.env.S2_APPROVAL || "untrusted", SB = process.env.S2_SANDBOX || "read-only";
const proc = spawn("codex", ["app-server", ...EXTRA], { cwd, stdio: ["pipe", "pipe", "pipe"] });
proc.stderr.on("data", (d) => log.push({ stderr: String(d).slice(0, 2000) }));
let nextId = 1;
const pending = new Map<number, (m: any) => void>();
const send = (o: unknown) => { log.push({ out: o }); proc.stdin.write(JSON.stringify(o) + "\n"); };
const call = (method: string, params: unknown) => new Promise<any>((ok) => { const id = nextId++; pending.set(id, ok); send({ id, method, params }); });
let onNote: (m: any) => void = () => {};
let asked = 0;

createInterface({ input: proc.stdout }).on("line", (line) => {
  let m: any; try { m = JSON.parse(line); } catch { log.push({ raw: line }); return; }
  log.push({ in: m });
  if (m.id !== undefined && m.method === undefined) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
  if (m.id !== undefined && m.method) {   // 서버가 묻는 요청 (권한)
    const allow = ++asked === 1;   // 첫 질문(파일 만들기)은 허용, 그다음(ls)은 거부
    send({ id: m.id, result: { decision: allow ? "accept" : "decline" } });
    return;
  }
  onNote(m);
});

const turnDone = (threadId: string) => new Promise<void>((ok) => { onNote = (m) => { if (m.method === "turn/completed" && m.params?.threadId === threadId) ok(); }; });
const finish = (code = 0) => { writeFileSync(outFile, JSON.stringify(log, null, 1)); proc.stdin.end(); setTimeout(() => process.exit(code), 500); };
setTimeout(() => { log.push({ timeout: true }); finish(1); }, 180_000);

(async () => {
  const init = await call("initialize", { clientInfo: { name: "agentdesk-spike", version: "0.0.1" } });
  console.log("initialize:", JSON.stringify(init).slice(0, 300));
  send({ method: "initialized" });
  if (mode === "models") {
    const r = await call("model/list", {});
    console.log("models:", JSON.stringify(r).slice(0, 1500));
    return finish();
  }
  let threadId: string;
  if (mode === "thread") {   // 대화방만 만들고 MCP가 켜지는지 본다 (토큰 안 씀)
    const cfg = process.env.S2_CONFIG ? JSON.parse(process.env.S2_CONFIG) : undefined;
    const t = await call("thread/start", { cwd, approvalPolicy: AP, sandbox: SB, ...(cfg ? { config: cfg } : {}), ...(MODEL ? { model: MODEL } : {}) });
    console.log("thread/start:", JSON.stringify(t).slice(0, 200));
    await new Promise((r) => setTimeout(r, 6000));
    return finish();
  }
  if (mode === "resume") {
    const r = await call("thread/resume", { threadId: resumeId, cwd, approvalPolicy: AP, sandbox: SB, ...(process.env.S2_CONFIG ? { config: JSON.parse(process.env.S2_CONFIG) } : {}), ...(MODEL ? { model: MODEL } : {}) });
    console.log("resume:", JSON.stringify(r).slice(0, 300));
    threadId = r.result?.thread?.id ?? resumeId;
    const done = turnDone(threadId);
    await call("turn/start", { threadId, input: [{ type: "text", text: "방금 만든 파일 이름만 한 단어로 답해 줘." }], ...(MODEL ? { model: MODEL } : {}) });
    await done;
    return finish();
  }
  const t = await call("thread/start", { cwd, approvalPolicy: AP, sandbox: SB, developerInstructions: "한국어로 아주 짧게 답한다.", ...(process.env.S2_CONFIG ? { config: JSON.parse(process.env.S2_CONFIG) } : {}), ...(MODEL ? { model: MODEL } : {}) });
  console.log("thread/start:", JSON.stringify(t).slice(0, 400));
  threadId = t.result?.thread?.id;
  let done = turnDone(threadId);
  await call("turn/start", { threadId, input: [{ type: "text", text: "이 폴더에 hello.txt 파일을 만들고 내용은 '안녕' 한 단어만 써 줘. 다른 일은 하지 마." }] });
  await done;
  done = turnDone(threadId);
  await call("turn/start", { threadId, input: [{ type: "text", text: "터미널에서 ls 명령을 실행해서 파일 목록을 보여 줘." }] });
  await done;
  console.log("threadId:", threadId);
  finish();
})();
