// 작업 폴더 보기·만들기. 홈 폴더 밖은 보지도 만들지도 않는다.
// 바로가기(심볼릭 링크)로 밖을 가리키는 경우도 실제 경로(realpath)로 확인해 막는다.
import { mkdir, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

export class FolderError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function expand(p: string, home: string): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  if (!isAbsolute(p)) throw new FolderError(400, "폴더 경로는 ~/ 로 시작하거나 전체 경로여야 해요.");
  return resolve(p);
}

export function display(abs: string, home: string): string {
  if (abs === home) return "~";
  return abs.startsWith(home + sep) ? "~/" + abs.slice(home.length + 1) : abs;
}

async function realHome(home: string): Promise<string> { return realpath(home); }

/** 실제 경로가 홈 안이면 그 실제 경로를, 아니면 오류 */
export async function insideHome(abs: string, home: string): Promise<string> {
  const h = await realHome(home);
  let real: string;
  try { real = await realpath(abs); } catch { throw new FolderError(404, "그 폴더를 찾을 수 없어요."); }
  if (real !== h && !real.startsWith(h + sep)) throw new FolderError(403, "홈 폴더 밖은 열 수 없어요.");
  return real;
}

export interface Listing { path: string; parent: string | null; dirs: { name: string; path: string }[] }

export async function listDirs(p: string, home: string): Promise<Listing> {
  const real = await insideHome(expand(p, home), home);
  const h = await realHome(home);
  const entries = await readdir(real, { withFileTypes: true }).catch(() => { throw new FolderError(403, "이 폴더는 열어 볼 권한이 없어요."); });
  const dirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))   // 숨김 폴더는 보여주지 않는다
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, "ko"))
    .map((name) => ({ name, path: display(join(real, name), h) }));
  return { path: display(real, h), parent: real === h ? null : display(dirname(real), h), dirs };
}

/** 새 폴더 이름: 앞뒤 공백 제거, 공백은 -, 경로·특수 문자 금지 */
export function cleanName(name: unknown): string {
  if (typeof name !== "string") throw new FolderError(400, "폴더 이름을 적어 주세요.");
  const n = name.trim().replace(/\s+/g, "-");
  if (!n) throw new FolderError(400, "폴더 이름을 적어 주세요.");
  if (n.length > 80) throw new FolderError(400, "폴더 이름이 너무 길어요. 80자 안으로 줄여 주세요.");
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(n)) throw new FolderError(400, "폴더 이름에 / \\ : * ? \" < > | 는 쓸 수 없어요.");
  if (n.startsWith(".")) throw new FolderError(400, "점(.)으로 시작하는 이름은 쓸 수 없어요.");
  return n;
}

/** 작업 폴더 뿌리(예: ~/에이전트작업) 안에 새 폴더를 만든다. 뿌리가 없으면 함께 만든다 */
export async function createFolder(rootAbs: string, name: unknown, home: string): Promise<string> {
  const n = cleanName(name);
  const h = await realHome(home);
  const rootResolved = resolve(rootAbs);
  if (rootResolved !== resolve(home) && !rootResolved.startsWith(resolve(home) + sep)) throw new FolderError(403, "작업 폴더는 홈 폴더 안에만 만들 수 있어요.");
  await mkdir(rootResolved, { recursive: true });
  const rootReal = await insideHome(rootResolved, home);
  const target = join(rootReal, n);
  if (basename(target) !== n) throw new FolderError(400, "폴더 이름을 다시 확인해 주세요.");
  try { await mkdir(target); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new FolderError(409, `"${n}" 폴더가 이미 있어요. 다른 이름을 쓰거나 기존 폴더 고르기를 쓰세요.`);
    throw new FolderError(500, "폴더를 만들지 못했어요.");
  }
  return display(target, h);
}
