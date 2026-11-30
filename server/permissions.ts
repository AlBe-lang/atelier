// 권한 질문 분류: 에이전트가 물어 온 일을 위험 / 주의 / 보통으로 나누고 쉬운 말로 바꾼다.
// 규칙 표로만 판단한다 (모델을 다시 부르지 않음 → 토큰 0). DESIGN.md 6장.
// 판단이 애매하면 한 단계 더 조심스러운 쪽으로 둔다.
import { basename, isAbsolute, join, resolve, sep } from "node:path";

export type Level = "danger" | "caution" | "normal";

export interface Classified {
  level: Level;
  title: string;          // "~해도 될까요?"
  plain: string;          // 무슨 일인지 쉬운 말 한두 문장
  reasons: string[];      // 이렇게 분류한 이유 (카드에 작게)
  cmd: string;            // 실제로 실행·기록될 내용 (펼쳐 보기)
  ruleKey: string | null; // "항상 허용"에 쓰는 열쇠. 위험이면 null (기억하지 않음)
}

const DELETE = /(^|[;&|]\s*|\s)(rm|rmdir|unlink|shred|srm|trash)(\s|$)/;
const DELETE_OTHER = /\bfind\b.*\s-delete\b|\bgit\s+(clean|reset\s+--hard|checkout\s+--\s|restore\b)|\bgit\s+branch\s+-D\b/;
const PUSH = /\bgit\s+push\b/;
const SUDO = /(^|[;&|]\s*)(sudo|su)\s|\bchmod\s+-R\b|\bchown\b|\bdiskutil\b|\bmkfs\b|\bdd\s+if=|\blaunchctl\b|\bcrontab\b|\bdefaults\s+write\b/;
const PIPE_SHELL = /\b(curl|wget)\b[^|;]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?|node)\b/;
const SEND = /\bcurl\b.*(\s-(d|F|T)\b|\s--data|\s--form|\s--upload-file|\s-X\s*(POST|PUT|PATCH|DELETE))|\bwget\b.*--post|\b(scp|sftp|ssh|nc|ncat|telnet|ftp)\s|\brsync\b.*\s\S+:/;
const INSTALL = /\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b|\bnpx\s|\bpip3?\s+install\b|\buv\s+(add|pip\s+install|sync)\b|\bbrew\s+(install|upgrade)\b|\bgem\s+install\b|\bcargo\s+(install|add)\b|\bgo\s+(get|install)\b/;
const NETWORK_READ = /\b(curl|wget)\b/;
const WRITE_VERB = /\b(mv|cp|touch|mkdir|tee|ln|chmod|truncate|install)\b|>{1,2}/;
const SECRET = /(^|[\/\s'"=<])(\.env(\.|$|\s)|\.ssh\/|\.aws\/|\.gnupg\/|id_rsa|id_ed25519|credentials|\.npmrc|\.netrc|\.git-credentials|Keychains\/)/;

function inside(p: string, cwd: string): boolean {
  const r = resolve(cwd, p);
  return r === cwd || r.startsWith(cwd + sep);
}

/** 명령 안에서 경로처럼 보이는 것 중 작업 폴더 밖인 것 */
export function outsidePaths(command: string, cwd: string, home: string): string[] {
  const out: string[] = [];
  for (const raw of command.split(/[\s;&|<>()'"]+/)) {
    if (!raw || raw === "/dev/null" || raw.startsWith("-") || raw.includes("://")) continue;
    let p: string | null = null;
    if (raw === "~" || raw.startsWith("~/")) p = join(home, raw.slice(2));
    else if (isAbsolute(raw)) p = raw;
    else if (raw === ".." || raw.startsWith("../") || raw.includes("/../")) p = resolve(cwd, raw);
    if (p && !inside(p, cwd)) out.push(raw);
  }
  return out;
}

/** "항상 허용" 열쇠: Bash는 첫 단어(설치 명령은 두 단어), 파일 도구는 도구 이름 */
export function bashKey(command: string): string {
  const words = command.trim().split(/\s+/);
  const two = ["npm", "pnpm", "yarn", "bun", "pip", "pip3", "uv", "brew", "git", "cargo", "go", "python", "python3", "node"];
  return two.includes(words[0]) && words[1] ? `${words[0]} ${words[1]}` : words[0] ?? "";
}

export function classify(tool: string, input: Record<string, unknown>, cwd: string, home: string): Classified {
  const reasons: string[] = [];
  if (tool === "Bash") {
    const command = String(input.command ?? "");
    const desc = typeof input.description === "string" && input.description ? input.description : "";
    const outside = outsidePaths(command, cwd, home);
    const key = `Bash:${bashKey(command)}`;
    const danger = (title: string, plain: string, why: string) =>
      ({ level: "danger" as const, title, plain, reasons: [why, ...reasons], cmd: command, ruleKey: null });

    if (PIPE_SHELL.test(command)) return danger("인터넷에서 받은 것을 바로 실행해도 될까요?", "인터넷에서 내려받은 내용을 확인 없이 바로 실행해요. 무엇이 실행될지 미리 알 수 없어요.", "인터넷에서 받은 것을 바로 실행해요");
    if (SUDO.test(command)) return danger("컴퓨터 설정을 바꿔도 될까요?", "관리자 권한이나 컴퓨터 전체 설정에 손을 대요. 작업 폴더 밖까지 영향이 갈 수 있어요.", "관리자 권한·컴퓨터 설정을 바꿔요");
    if (DELETE.test(command) || DELETE_OTHER.test(command)) {
      if (outside.length) reasons.push(`작업 폴더 밖: ${outside.slice(0, 3).join(", ")}`);
      return danger("파일을 지워도 될까요?", "파일이나 폴더를 지워요. 휴지통으로 가지 않고 바로 사라져서 되돌리기 어려워요.", "파일을 지워요");
    }
    if (PUSH.test(command)) return danger("인터넷 저장소에 올려도 될까요?", "작업한 내용을 GitHub 같은 인터넷 저장소에 올려요. 다른 사람이 볼 수 있어요.", "인터넷 저장소에 올려요");
    if (SEND.test(command)) return danger("인터넷으로 보내도 될까요?", "이 컴퓨터의 내용을 다른 컴퓨터나 인터넷 주소로 보내요.", "인터넷·다른 컴퓨터로 보내요");
    if (SECRET.test(command)) return danger("비밀 정보 파일을 건드려도 될까요?", "비밀번호·열쇠가 들어 있을 수 있는 파일을 읽거나 바꿔요.", "비밀 정보가 든 파일이에요");
    if (outside.length && WRITE_VERB.test(command)) return danger("작업 폴더 밖을 바꿔도 될까요?", "작업 폴더가 아닌 곳의 파일을 만들거나 옮기거나 바꿔요.", `작업 폴더 밖: ${outside.slice(0, 3).join(", ")}`);
    if (outside.length) reasons.push(`작업 폴더 밖 경로가 들어 있어요: ${outside.slice(0, 3).join(", ")}`);
    if (INSTALL.test(command)) return { level: "caution", title: "필요한 부품을 설치해도 될까요?", plain: "인터넷에서 부품(패키지)을 내려받아 이 폴더에 설치해요." + (desc ? ` (${desc})` : ""), reasons: ["부품을 설치해요", ...reasons], cmd: command, ruleKey: key };
    if (NETWORK_READ.test(command)) reasons.push("인터넷에서 내용을 받아요");
    // `… > hello.txt` 처럼 파일에 쓰는 명령 (Codex는 파일을 이렇게 만든다, S2): 제목에 파일 이름을
    const into = command.match(/>{1,2}\s*(['"]?)([^\s'"|;&]+)\1\s*$/);
    if (into && into[2] !== "/dev/null") return { level: "caution", title: `${basename(into[2])} 파일에 써도 될까요?`, plain: desc || "명령으로 작업 폴더 안 파일을 만들거나 내용을 써요.", reasons: ["명령으로 파일에 써요", ...reasons], cmd: command, ruleKey: key };
    return { level: "caution", title: "명령을 실행해도 될까요?", plain: desc ? `${desc}` : "이 컴퓨터에서 명령을 실행해요.", reasons: ["명령을 실행해요", ...reasons], cmd: command, ruleKey: key };
  }

  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") {
    const file = String(input.file_path ?? input.notebook_path ?? input.path ?? "");
    const name = basename(file) || "파일";
    const verb = tool === "Write" ? "만들어도" : "고쳐도";
    const cmd = tool === "Write" ? `${file}\n\n${String(input.content ?? "").slice(0, 600)}` : `${file}\n\n- ${String(input.old_string ?? "").slice(0, 300)}\n+ ${String(input.new_string ?? "").slice(0, 300)}`;
    if (!file || !inside(file, cwd)) return { level: "danger", title: `작업 폴더 밖의 ${name} 파일을 ${verb} 될까요?`, plain: "작업 폴더가 아닌 곳의 파일을 바꿔요. 다른 프로그램이나 설정에 영향이 갈 수 있어요.", reasons: ["작업 폴더 밖이에요"], cmd, ruleKey: null };
    if (SECRET.test(file)) return { level: "danger", title: `${name} 파일을 ${verb} 될까요?`, plain: "비밀번호·열쇠가 들어 있을 수 있는 파일이에요.", reasons: ["비밀 정보가 든 파일이에요"], cmd, ruleKey: null };
    return { level: "caution", title: `${name} 파일을 ${verb} 될까요?`, plain: tool === "Write" ? "작업 폴더에 파일을 새로 만들거나 덮어써요." : "작업 폴더에 있는 파일 내용을 바꿔요.", reasons: ["작업 폴더 안 파일이에요"], cmd, ruleKey: `${tool === "Write" ? "Write" : "Edit"}:*` };
  }

  if (tool === "WebFetch" || tool === "WebSearch") {
    const what = String(input.url ?? input.query ?? "");
    return { level: "caution", title: "인터넷에서 찾아봐도 될까요?", plain: "인터넷 주소를 열거나 검색해서 내용을 읽어요. 이 컴퓨터의 파일은 보내지 않아요.", reasons: ["인터넷에서 읽어요"], cmd: what, ruleKey: `${tool}:*` };
  }

  if (tool === "Read" || tool === "Glob" || tool === "Grep" || tool === "LS") {
    const file = String(input.file_path ?? input.path ?? cwd);
    if (SECRET.test(file)) return { level: "danger", title: "비밀 정보 파일을 읽어도 될까요?", plain: "비밀번호·열쇠가 들어 있을 수 있는 파일을 읽어요.", reasons: ["비밀 정보가 든 파일이에요"], cmd: file, ruleKey: null };
    if (!inside(file, cwd)) return { level: "caution", title: "작업 폴더 밖 파일을 읽어도 될까요?", plain: "작업 폴더가 아닌 곳의 파일을 읽기만 해요. 바꾸지는 않아요.", reasons: ["작업 폴더 밖이에요"], cmd: file, ruleKey: null };
    return { level: "normal", title: "파일을 읽어도 될까요?", plain: "작업 폴더의 파일을 읽기만 해요.", reasons: ["읽기만 해요"], cmd: file, ruleKey: `${tool}:*` };
  }

  return { level: "caution", title: `${tool} 기능을 써도 될까요?`, plain: "에이전트가 이 기능을 쓰려고 해요. 무엇을 하는지 펼쳐서 확인해 보세요.", reasons: ["처음 보는 기능이에요"], cmd: JSON.stringify(input, null, 1).slice(0, 800), ruleKey: null };
}
