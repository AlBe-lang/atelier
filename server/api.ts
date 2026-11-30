// /api/* 처리. 접속 토큰·Host·Origin 확인은 main.ts가 먼저 끝낸 뒤에 온다.
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import { KNOWN_AGENTS } from "./agents/registry.ts";
import { discover, type Found } from "./agents/discover.ts";
import { createFolder, display, expand, FolderError, listDirs } from "./folders.ts";
import { CMD_PATTERN, type CustomAgent, type Store } from "./store.ts";
import { deleteSecret, hasSecret, SecretError, setSecret } from "./secrets.ts";
import { CHANNELS, NotifyError, Notifier, type Channel } from "./notify.ts";

export interface ApiContext {
  store: Store;
  homeDir: string;
  pathEnv: string;
  version: string;
  notifier: Notifier;
  port?: number;
}

const JSON_TYPE = "application/json; charset=utf-8";
function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": JSON_TYPE, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, limit = 16 * 1024): Promise<Record<string, unknown>> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new FolderError(415, "JSON으로 보내 주세요.");
  let size = 0; const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new FolderError(413, "보낸 내용이 너무 커요.");
    chunks.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch { throw new FolderError(400, "보낸 내용을 읽지 못했어요."); }
}

/* 에이전트 찾기는 몇 초 걸릴 수 있어서 30초 동안 결과를 기억한다 */
let cache: { at: number; key: string; found: Map<string, Found> } | null = null;
async function findAll(cmds: string[], pathEnv: string, refresh: boolean) {
  const key = cmds.join(",") + "|" + pathEnv;
  if (!refresh && cache && cache.key === key && Date.now() - cache.at < 30_000) return cache.found;
  const found = await discover(cmds, pathEnv);
  cache = { at: Date.now(), key, found };
  return found;
}
export function clearAgentCache() { cache = null; }

async function agentsList(ctx: ApiContext, refresh: boolean) {
  const cfg = await ctx.store.load();
  const all = [
    ...KNOWN_AGENTS.map((a) => ({ ...a, custom: false })),
    ...cfg.customAgents.filter((c) => !KNOWN_AGENTS.some((k) => k.cmd === c.cmd)).map((a) => ({ ...a, custom: true })),
  ];
  const found = await findAll([...new Set(all.map((a) => a.cmd))], ctx.pathEnv, refresh);
  return all.map((a) => {
    const f = found.get(a.cmd)!;
    // talk: 지금 이 화면에서 대화할 수 있는지 (전용 연결·ACP. "터미널 화면"은 아직 연결하지 않음)
    const talk = f.installed && ("adapter" in a ? true : a.link === "ACP");
    return { ...a, installed: f.installed, version: f.version, path: f.path ? display(f.path, ctx.homeDir) : null, talk };
  });
}

export async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL, ctx: ApiContext): Promise<void> {
  const m = req.method ?? "GET";
  const p = url.pathname;
  try {
    if (m === "GET" && p === "/api/health") return send(res, 200, { ok: true, version: ctx.version });

    if (m === "GET" && p === "/api/agents") return send(res, 200, { agents: await agentsList(ctx, url.searchParams.has("refresh")) });

    if (m === "POST" && p === "/api/agents") {
      const b = await readJson(req);
      const name = typeof b.name === "string" ? b.name.trim() : "";
      const cmd = typeof b.cmd === "string" ? b.cmd.trim() : "";
      const link = b.link === "ACP" ? "ACP" : "터미널 화면";
      if (!name || name.length > 40) return send(res, 400, { error: "이름을 40자 안으로 적어 주세요." });
      if (!CMD_PATTERN.test(cmd)) return send(res, 400, { error: "실행 명령은 qwen 처럼 이름만 적어 주세요. 경로·공백·특수 문자는 쓸 수 없어요." });
      const cfg = await ctx.store.load();
      if (KNOWN_AGENTS.some((k) => k.cmd === cmd) || cfg.customAgents.some((c) => c.cmd === cmd))
        return send(res, 409, { error: `"${cmd}"는 이미 목록에 있어요.` });
      const color = typeof b.color === "string" && /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#667085";
      const agent: CustomAgent = { id: `c-${cmd}-${randomBytes(3).toString("hex")}`, name, cmd, link, color };
      cfg.customAgents.push(agent);
      await ctx.store.save(cfg);
      clearAgentCache();
      const list = await agentsList(ctx, true);
      return send(res, 201, { agent: list.find((a) => a.id === agent.id), agents: list });
    }

    const del = p.match(/^\/api\/agents\/([A-Za-z0-9._-]+)$/);
    if (m === "DELETE" && del) {
      const cfg = await ctx.store.load();
      const before = cfg.customAgents.length;
      cfg.customAgents = cfg.customAgents.filter((c) => c.id !== del[1]);
      if (cfg.customAgents.length === before) return send(res, 404, { error: "직접 추가한 에이전트만 뺄 수 있어요." });
      await ctx.store.save(cfg);
      return send(res, 200, { agents: await agentsList(ctx, false) });
    }

    if (m === "GET" && p === "/api/folders") {
      const cfg = await ctx.store.load();
      const at = url.searchParams.get("path");
      if (!at) {
        // 처음 열 때: 작업 폴더 뿌리(없으면 홈)
        const root = display(cfg.workRoot, ctx.homeDir);
        try { return send(res, 200, { ...(await listDirs(root, ctx.homeDir)), workRoot: root }); }
        catch { return send(res, 200, { ...(await listDirs("~", ctx.homeDir)), workRoot: root }); }
      }
      return send(res, 200, { ...(await listDirs(at, ctx.homeDir)), workRoot: display(cfg.workRoot, ctx.homeDir) });
    }

    if (m === "POST" && p === "/api/folders") {
      const b = await readJson(req);
      const cfg = await ctx.store.load();
      const path = await createFolder(cfg.workRoot, b.name, ctx.homeDir);
      return send(res, 201, { path });
    }

    // 이 폴더에서 항상 허용한 일: 보기·지우기
    if (m === "GET" && p === "/api/allow") {
      const rules = await ctx.store.loadAllow();
      const h = await realpath(ctx.homeDir);
      return send(res, 200, { rules: rules.map((r) => ({ ...r, folder: display(r.folder, h) })) });
    }
    const delAllow = p.match(/^\/api\/allow\/([0-9a-f]{12})$/);
    if (m === "DELETE" && delAllow) {
      const rules = await ctx.store.loadAllow();
      const left = rules.filter((r) => r.id !== delAllow[1]);
      if (left.length === rules.length) return send(res, 404, { error: "그 규칙을 찾지 못했어요." });
      await ctx.store.saveAllow(left);
      return send(res, 200, { ok: true });
    }

    // 화면 설정 (테마·글꼴·권한 방식 등). 비밀은 여기 넣지 않는다
    if (m === "GET" && p === "/api/settings") return send(res, 200, { settings: await ctx.store.loadSettings() });
    if (m === "PUT" && p === "/api/settings") {
      const b = await readJson(req, 64 * 1024);
      const v = b.settings;
      if (!v || typeof v !== "object" || Array.isArray(v)) return send(res, 400, { error: "설정을 읽지 못했어요." });
      const clean = { ...(v as Record<string, unknown>) };
      for (const k of Object.keys(clean)) if (/key|token|secret|password/i.test(k)) delete clean[k];   // 혹시 섞여 와도 저장하지 않는다
      await ctx.store.saveSettings(clean);
      return send(res, 200, { ok: true });
    }

    // API 키: 저장·지우기·있는지 보기. 값은 절대 돌려주지 않는다
    const sec = p.match(/^\/api\/secrets\/(apikey:[A-Za-z0-9._-]{1,64})$/);
    if (m === "GET" && p === "/api/secrets") {
      const names = (url.searchParams.get("names") ?? "").split(",").filter(Boolean).slice(0, 20);
      const have: Record<string, boolean> = {};
      for (const n of names) { try { have[n] = await hasSecret(n, ctx.pathEnv); } catch { have[n] = false; } }
      return send(res, 200, { have });
    }
    if (m === "PUT" && sec) {
      const b = await readJson(req);
      await setSecret(sec[1], String(b.value ?? ""), ctx.pathEnv);
      return send(res, 200, { ok: true });
    }
    if (m === "DELETE" && sec) { await deleteSecret(sec[1], ctx.pathEnv); return send(res, 200, { ok: true }); }

    // 메신저 알림: 연결 상태·연결·끊기·시험으로 보내기 (토큰·주소는 돌려주지 않는다)
    if (m === "GET" && p === "/api/notify") return send(res, 200, { channels: await ctx.notifier.status() });
    if (m === "GET" && p === "/api/notify/kakao/login") return send(res, 200, { url: await ctx.notifier.kakaoLoginUrl(`http://127.0.0.1:${ctx.port}/oauth/kakao`) });
    const nt = p.match(/^\/api\/notify\/([a-z]+)(\/test)?$/);
    if (nt && (CHANNELS as string[]).includes(nt[1])) {
      const ch = nt[1] as Channel;
      if (m === "PUT" && !nt[2]) { const b = await readJson(req); await ctx.notifier.connect(ch, String(b.value ?? ""), String(b.secret ?? "")); return send(res, 200, { channels: await ctx.notifier.status() }); }
      if (m === "DELETE" && !nt[2]) { await ctx.notifier.disconnect(ch); return send(res, 200, { channels: await ctx.notifier.status() }); }
      if (m === "POST" && nt[2]) { await ctx.notifier.send(ch, "[아틀리에] 시험으로 보낸 알림이에요. 잘 왔다면 연결이 끝났어요."); return send(res, 200, { ok: true }); }
    }

    if (m === "GET" && p === "/api/config") {
      const cfg = await ctx.store.load();
      return send(res, 200, { workRoot: display(cfg.workRoot, ctx.homeDir) });
    }
    if (m === "PUT" && p === "/api/config") {
      const b = await readJson(req);
      const cfg = await ctx.store.load();
      if (typeof b.workRoot === "string") {
        const abs = expand(b.workRoot, ctx.homeDir);
        if (abs !== ctx.homeDir && !abs.startsWith(ctx.homeDir + "/")) return send(res, 403, { error: "작업 폴더는 홈 폴더 안이어야 해요." });
        cfg.workRoot = abs;
      }
      await ctx.store.save(cfg);
      return send(res, 200, { workRoot: display(cfg.workRoot, ctx.homeDir) });
    }

    return send(res, 404, { error: "없는 API예요." });
  } catch (e) {
    if (e instanceof FolderError || e instanceof SecretError || e instanceof NotifyError) return send(res, e.status, { error: e.message });
    console.error("[api]", e);
    return send(res, 500, { error: "서버에서 문제가 생겼어요. 터미널 창의 메시지를 확인해 주세요." });
  }
}
