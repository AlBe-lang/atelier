// API 키 같은 비밀은 macOS 키체인에만 둔다 (파일·설정·화면에는 절대 쓰지 않음).
// macOS 기본 `security` 명령을 셸 없이(execFile) 부른다.
// 알려진 한계: 저장하는 순간 값이 `security`의 실행 인자로 넘어가서, 그 짧은 순간 같은 사용자의
// 프로세스 목록에서 보일 수 있다. 다른 사용자는 볼 수 없다.
import { execFile } from "node:child_process";

export const SERVICE = "agentdesk";
export const SECRET_NAME = /^(apikey|msg):[A-Za-z0-9._-]{1,64}$/;   // 에이전트 API 키, 메신저 토큰·웹훅 주소

export class SecretError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function run(args: string[], pathEnv: string): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile("security", args, { env: { ...process.env, PATH: pathEnv }, timeout: 10_000 }, (err, stdout) => {
      const code = err ? (typeof (err as any).code === "number" ? (err as any).code : 1) : 0;
      done({ code, out: String(stdout ?? "") });
    });
  });
}

function check(name: string) {
  if (process.platform !== "darwin" && !process.env.AGENTDESK_FAKE_KEYCHAIN) throw new SecretError(501, "지금은 macOS 키체인만 지원해요. 윈도우는 나중에 지원해요.");
  if (!SECRET_NAME.test(name)) throw new SecretError(400, "허용되지 않은 이름이에요.");
}

export async function setSecret(name: string, value: string, pathEnv: string): Promise<void> {
  check(name);
  if (typeof value !== "string" || !value.trim() || value.length > 4096 || /[\r\n]/.test(value)) throw new SecretError(400, "키 값을 다시 확인해 주세요.");
  // -U: 이미 있으면 바꾼다
  const r = await run(["add-generic-password", "-U", "-s", SERVICE, "-a", name, "-w", value.trim()], pathEnv);
  if (r.code !== 0) throw new SecretError(500, "키체인에 저장하지 못했어요. 키체인 접근을 허용했는지 확인해 주세요.");
}

export async function hasSecret(name: string, pathEnv: string): Promise<boolean> {
  check(name);
  return (await run(["find-generic-password", "-s", SERVICE, "-a", name], pathEnv)).code === 0;
}

/** 서버 안에서만 쓴다. 화면으로는 절대 보내지 않는다 */
export async function getSecret(name: string, pathEnv: string): Promise<string | null> {
  check(name);
  const r = await run(["find-generic-password", "-s", SERVICE, "-a", name, "-w"], pathEnv);
  return r.code === 0 ? r.out.replace(/\n$/, "") : null;
}

export async function deleteSecret(name: string, pathEnv: string): Promise<void> {
  check(name);
  await run(["delete-generic-password", "-s", SERVICE, "-a", name], pathEnv);   // 없어도 괜찮다
}

/** 에이전트별 API 키를 넘기는 환경 변수 이름 */
export const API_KEY_ENV: Record<string, string> = {
  claude: "ANTHROPIC_API_KEY",
  codex: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
};
