// PRD 13장 성공 기준 4: 같은 요청에서 시각 설명을 켜도 출력 토큰 증가 10% 이내.
// 실제 Claude Code(구독)로 같은 질문을 '글만'과 '그림 섞기' 지시로 번갈아 보내 output_tokens를 비교한다.
// 도구는 쓰지 않게 막고, 빈 임시 폴더에서 실행한다. 실행: node test/spikes/measure-tokens.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildInstructions } from "../../server/blocks.ts";

const cwd = mkdtempSync(join(tmpdir(), "atelier-tokens-"));
const PROMPTS = [
  "동네 빵집 홈페이지를 처음 만들려면 어떤 순서로 하면 돼?",
  "웹사이트를 무료로 올릴 수 있는 방법 세 가지를 비교해 줘.",
  "내 블로그 방문자가 월별로 120, 180, 260명이야. 어떻게 늘었는지 설명해 줘.",
];
const REPEAT = 2;
const out: Record<string, { text: number[]; diagram: number[]; usedBlock: number }> = {};
for (const p of PROMPTS) {
  out[p] = { text: [], diagram: [], usedBlock: 0 };
  for (let r = 0; r < REPEAT; r++) for (const visual of ["text", "diagram"] as const) {
    const raw = execFileSync("claude", ["-p", p, "--output-format", "json", "--append-system-prompt", buildInstructions("", visual), "--disallowedTools", "Bash,Edit,Write,Read,WebFetch,WebSearch,Task,Glob,Grep"], { cwd, encoding: "utf8", timeout: 180_000 });
    const j = JSON.parse(raw);
    out[p][visual].push(j.usage.output_tokens);
    if (visual === "diagram" && /```agentdesk-/.test(j.result)) out[p].usedBlock++;
    process.stderr.write(".");
  }
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const rows = Object.entries(out).map(([p, v]) => ({ prompt: p, text: v.text, diagram: v.diagram, changePct: Math.round((sum(v.diagram) / sum(v.text) - 1) * 100), usedBlock: `${v.usedBlock}/${REPEAT}` }));
const T = sum(rows.flatMap((r) => r.text)), D = sum(rows.flatMap((r) => r.diagram));
console.log(JSON.stringify({ rows, totalText: T, totalDiagram: D, totalChangePct: Math.round((D / T - 1) * 1000) / 10 }, null, 2));
