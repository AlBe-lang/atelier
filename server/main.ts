// 두레 서버: 화면 파일 + API + WebSocket. 127.0.0.1에서만 연다.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { homedir } from "node:os";
import { COOKIE, hostOk, originOk, readCookie, sameToken, tokenCookie } from "./auth.ts";
import { handleApi, type ApiContext } from "./api.ts";
import { rootNameFor, Store } from "./store.ts";
import { Sessions } from "./sessions.ts";
import { Notifier } from "./notify.ts";
import { setServerLang, t } from "./i18n.ts";

export const VERSION = "0.1.0";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "frame-ancestors 'none'",
};

export interface ServerOptions {
  port: number;          // 0이면 빈 포트를 알아서 고름 (시험용)
  token: string;
  webDir: string;
  homeDir?: string;      // 기본: 이 컴퓨터 사용자의 홈 (시험에서는 임시 폴더)
  dataDir?: string;      // 기본: ~/.agentdesk
  pathEnv?: string;      // 에이전트를 찾을 PATH (기본: 지금 PATH)
  onSocket?: (ws: WebSocket) => void;
  fetchImpl?: ConstructorParameters<typeof Notifier>[1];   // 시험용: 메신저로 실제로 보내지 않고 요청만 받는다
  editorAppDirs?: string[];   // 시험용: 맥 앱을 찾을 폴더
  launchEditor?: ApiContext["launchEditor"];   // 시험용: 편집기를 실제로 띄우지 않음
}

export interface Running {
  port: number;
  url: string;           // 토큰이 붙은 첫 접속 주소
  sessions: Sessions;
  close: () => Promise<void>;
}

function deny(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
  res.end(`<!doctype html><meta charset="utf-8"><title>두레</title>
<body style="font-family:system-ui;padding:40px;line-height:1.6">
<h1 style="font-size:20px">${t("들어올 수 없어요")}</h1><p>${message}</p></body>`);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store", ...SECURITY_HEADERS });
  res.end(JSON.stringify(body));
}

async function serveStatic(webDir: string, urlPath: string, res: ServerResponse) {
  const root = resolve(webDir);
  const rel = normalize(decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath)).replace(/^([/\\])+/, "");
  const file = resolve(root, rel);
  // 화면 폴더 밖 파일은 절대 내보내지 않는다
  if (file !== root && !file.startsWith(root + sep)) return deny(res, 403, t("허용되지 않은 경로예요."));
  try {
    const s = await stat(file);
    if (!s.isFile()) return deny(res, 404, t("파일을 찾을 수 없어요."));
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache", ...SECURITY_HEADERS });
    res.end(body);
  } catch {
    deny(res, 404, t("파일을 찾을 수 없어요."));
  }
}

export function startServer(opts: ServerOptions): Promise<Running> {
  let port = opts.port;
  const homeDir = opts.homeDir ?? homedir();
  const api: ApiContext = {
    store: new Store(opts.dataDir ?? join(homeDir, ".agentdesk"), homeDir),
    homeDir,
    pathEnv: opts.pathEnv ?? process.env.PATH ?? "",
    version: VERSION,
    notifier: new Notifier(opts.pathEnv ?? process.env.PATH ?? "", opts.fetchImpl),
    editorAppDirs: opts.editorAppDirs,
    launchEditor: opts.launchEditor,
  };
  const sessions = new Sessions(homeDir, api.pathEnv, api.store, api.notifier);
  // 브라우저 화면은 쿠키로, VS Code 확장처럼 브라우저가 아닌 곳은 "Authorization: Bearer 표"로 들어온다.
  // 표는 켤 때마다 새로 만들고, 나만 읽을 수 있는 접속 파일(connect.json, 600)에만 적는다
  const bearer = (req: IncomingMessage) => { const h = req.headers.authorization; return !!h && h.startsWith("Bearer ") && sameToken(h.slice(7), opts.token); };
  const authed = (req: IncomingMessage) => sameToken(readCookie(req, COOKIE), opts.token) || bearer(req);

  const server = createServer(async (req, res) => {
    if (!hostOk(req, port)) return deny(res, 403, t("이 주소로는 들어올 수 없어요. 두레가 연 주소를 쓰세요."));
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

    // 처음 접속: 주소에 실린 토큰을 쿠키로 바꾸고, 주소에서 토큰을 지운다
    const tok = url.searchParams.get("t");
    if (tok !== null) {
      if (!sameToken(tok, opts.token)) return deny(res, 403, t("접속 열쇠가 맞지 않아요. 두레를 다시 실행하세요."));
      res.writeHead(302, { "Set-Cookie": tokenCookie(opts.token), Location: "/", ...SECURITY_HEADERS });
      return res.end();
    }
    // 카카오 로그인에서 돌아옴: 다른 사이트에서 넘어온 요청이라 SameSite=Strict 쿠키가 오지 않는다.
    // 쿠키 대신 우리가 만든 한 번용 state(10분)로만 확인하고, 결과만 보여 준다 (아무것도 돌려주지 않음)
    if (url.pathname === "/oauth/kakao" && req.method === "GET") {
      let ok = true, msg = t("카카오톡 연결이 끝났어요. 이 창을 닫고 두레로 돌아가세요.");
      try {
        if (url.searchParams.get("error")) throw new Error(t("카카오 로그인을 취소했거나 동의하지 않았어요."));
        await api.notifier.kakaoCallback(String(url.searchParams.get("code") ?? ""), String(url.searchParams.get("state") ?? ""));
      } catch (e) { ok = false; msg = e instanceof Error ? e.message : t("카카오 로그인을 끝내지 못했어요."); }
      res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
      return res.end(`<!doctype html><meta charset="utf-8"><title>${t("카카오톡 연결")}</title><body style="font:16px system-ui;padding:40px;max-width:520px;margin:auto"><h1 style="font-size:20px">${ok ? t("연결됐어요") : t("연결하지 못했어요")}</h1><p>${msg.replace(/[<>&"]/g, "")}</p><p><a href="/">${t("두레로 돌아가기")}</a></p></body>`);
    }
    if (!authed(req)) return deny(res, 403, t("접속 열쇠가 없어요. 터미널에 나온 주소로 다시 여세요."));

    if (url.pathname.startsWith("/api/")) {
      if (!originOk(req, port)) return json(res, 403, { error: t("다른 사이트에서 온 요청이에요.") });
      // 무언가를 바꾸는 요청은 우리 화면에서 보낸 것(Origin이 있는 것)만 받는다
      const changes = req.method !== "GET" && req.method !== "HEAD";
      if (changes && !req.headers.origin && !bearer(req)) return json(res, 403, { error: t("이 화면에서 보낸 요청이 아니에요.") });
      return handleApi(req, res, url, { ...api, port });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return deny(res, 405, t("허용되지 않은 요청이에요."));
    return serveStatic(opts.webDir, url.pathname, res);
  });

  // 확장은 WebSocket 머리를 못 바꿔서 하위 프로토콜에 표를 싣는다: ["dure", "dure.bearer.<표>"]. 서버는 "dure"만 돌려준다
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (set) => (set.has("dure") ? "dure" : false) });
  const wsBearer = (req: IncomingMessage) => String(req.headers["sec-websocket-protocol"] ?? "").split(",").map((x) => x.trim())
    .some((p) => p.startsWith("dure.bearer.") && sameToken(p.slice(12), opts.token));
  server.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    // 브라우저는 WebSocket에 항상 Origin을 붙인다. 없거나 다르면 거절
    const browserOk = !!req.headers.origin && sameToken(readCookie(req, COOKIE), opts.token);
    if (path !== "/ws" || !hostOk(req, port) || !originOk(req, port) || !(browserOk || wsBearer(req))) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: "hello", version: VERSION }));
      sessions.attach(ws);
      opts.onSocket?.(ws);
    });
  });

  // 서버가 쓰는 말의 언어: 저장된 설정에서 한 번 읽는다 ("" = 컴퓨터 따라가기 → 서버는 한국어)
  const connectFile = join(api.store.dir, "connect.json");
  const restored = api.store.loadSettings().then((s) => { setServerLang(s.lang || "ko"); api.store.rootName = rootNameFor(s.lang); })
    .then(() => sessions.restore());   // 지난번에 열어 둔 창을 "쉬는 중"으로 되살린다
  return restored.then(() => new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port, "127.0.0.1", () => {
      const addr = server.address();
      port = typeof addr === "object" && addr ? addr.port : opts.port;
      // 접속 파일: VS Code 확장이 읽는다. 폴더 700, 파일 600
      // 파일을 다 쓴 뒤에 켜졌다고 알린다 (바로 읽어도 있게)
      void mkdir(api.store.dir, { recursive: true, mode: 0o700 })
        .then(() => writeFile(connectFile, JSON.stringify({ port, token: opts.token, pid: process.pid, version: VERSION }), { mode: 0o600 }))
        .then(() => chmod(connectFile, 0o600)).catch(() => {}).then(() => ok({
        port,
        url: `http://127.0.0.1:${port}/?t=${opts.token}`,
        sessions,
        close: async () => {
          await sessions.closeAll();   // 에이전트 프로세스를 남기지 않는다
          try { if (JSON.parse(await readFile(connectFile, "utf8")).token === opts.token) await rm(connectFile); } catch { /* 없거나 다른 두레의 것 */ }
          await new Promise<void>((done) => { wss.clients.forEach((c) => c.terminate()); wss.close(); server.close(() => done()); });
        },
      }));
    });
  }));
}

// 화면 폴더: 소스로 켤 때는 server/../web, npm으로 설치해 dist/server에서 켤 때는 dist/server/../../web
export const WEB_DIR = [join(import.meta.dirname, "..", "web"), join(import.meta.dirname, "..", "..", "web")]
  .find((d) => existsSync(join(d, "index.html"))) ?? join(import.meta.dirname, "..", "web");

