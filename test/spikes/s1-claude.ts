// S1 첫 시험: Claude Code stream-json 주고받기 확인
// 실행: node test/spikes/s1-claude.ts <작업폴더> <저장할 fixture 이름>
// 확인할 것: (1) 글이 어떻게 흘러오나 (2) 권한 질문이 어떻게 오고 어떻게 답하나 (3) 사용량 (4) 세션 id
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const cwd = process.argv[2];
const name = process.argv[3] ?? "s1";
if (!cwd) throw new Error("작업 폴더를 주세요");

const args = [
  "-p",
  "--input-format", "stream-json",
  "--output-format", "stream-json",
  "--verbose",
  "--include-partial-messages",
  "--permission-prompts", "host",
  "--permission-prompt-tool", "stdio",
  "--model", "haiku",
  "--permission-mode", "manual",
  "--strict-mcp-config",
  "--setting-sources", "project,local",
  "--append-system-prompt", "Answer in Korean, briefly.",
];
// 선택: DENY=1이면 권한을 거부, RESUME=<세션id>면 그 대화를 이어서
if (process.env.RESUME) args.push("--resume", process.env.RESUME);
const child = spawn("claude", args, { cwd, stdio: ["pipe", "pipe", "pipe"] });

const log: unknown[] = [];
const send = (obj: unknown) => { log.push({ dir: "in", obj }); child.stdin.write(JSON.stringify(obj) + "\n"); };

let buf = "";
let turns = 0;
child.stdout.on("data", (d: Buffer) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg: any;
    try { msg = JSON.parse(line); } catch { log.push({ dir: "out-raw", line }); continue; }
    log.push({ dir: "out", obj: msg });
    // 권한 질문에 답하기 (가 방식): control_request → control_response
    if (msg.type === "control_request") {
      const r = msg.request ?? {};
      console.error(`[control_request] ${r.subtype} ${r.tool_name ?? ""} ${JSON.stringify(r.input ?? {}).slice(0, 120)}`);
      if (r.subtype === "can_use_tool") {
        const answer = process.env.DENY
          ? { behavior: "deny", message: "사용자가 거부했어요. 다른 방법을 쓰지 말고 멈추세요." }
          : { behavior: "allow", updatedInput: r.input };
        send({ type: "control_response", response: { subtype: "success", request_id: msg.request_id, response: answer } });
      }
    }
    if (msg.type === "result") {
      turns++;
      console.error(`[result] turn ${turns} usage=${JSON.stringify(msg.usage ?? {}).slice(0, 200)} session=${msg.session_id}`);
      if (turns === 1) {
        // 두 번째 차례: 같은 프로세스에 이어서 보내기 (대화가 이어지는지)
        send({ type: "user", message: { role: "user", content: [{ type: "text", text: "방금 만든 파일 이름이 뭐였지? 한 줄로." }] } });
      } else {
        child.stdin.end();
      }
    }
  }
});
child.stderr.on("data", (d: Buffer) => log.push({ dir: "stderr", text: d.toString() }));
child.on("exit", (code) => {
  writeFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), JSON.stringify(log, null, 1));
  const types: Record<string, number> = {};
  for (const e of log as any[]) if (e.dir === "out") { const k = e.obj.type + (e.obj.subtype ? ":" + e.obj.subtype : "") + (e.obj.event?.type ? ":" + e.obj.event.type : ""); types[k] = (types[k] ?? 0) + 1; }
  console.error(`[exit] code=${code}`);
  console.error(JSON.stringify(types, null, 1));
});

// 첫 차례: 파일을 하나 만들게 해서 권한 질문을 일부러 일으킨다
const first = process.env.FIRST ?? "hello.txt 파일을 만들고 안에 '안녕'이라고 써줘. 그리고 끝났다고 한 줄로 말해줘.";
send({ type: "user", message: { role: "user", content: [{ type: "text", text: first }] } });
if (false) send({ type: "user", message: { role: "user", content: [{ type: "text", text: "hello.txt 파일을 만들고 안에 '안녕'이라고 써줘. 그리고 끝났다고 한 줄로 말해줘." }] } });
const timer = setTimeout(() => { console.error("[timeout] 120초 지남, 멈춤"); child.kill(); }, 120_000);
child.on("exit", () => clearTimeout(timer));
