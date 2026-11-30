// 아틀리에 서버: 화면 파일 + API + WebSocket. 127.0.0.1에서만 연다.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { homedir } from "node:os";
import { COOKIE, hostOk, originOk, readCookie, sameToken, tokenCookie } from "./auth.ts";
import { handleApi, type ApiContext } from "./api.ts";
import { Store } from "./store.ts";
import { Sessions } from "./sessions.ts";
import { Notifier } from "./notify.ts";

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
}

export interface Running {
  port: number;
  url: string;           // 토큰이 붙은 첫 접속 주소
  sessions: Sessions;
  close: () => Promise<void>;
}

function deny(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
  res.end(`<!doctype html><meta charset="utf-8"><title>아틀리에</title>
<body style="font-family:system-ui;padding:40px;line-height:1.6">
<h1 style="font-size:20px">들어올 수 없어요</h1><p>${message}</p></body>`);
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
  if (file !== root && !file.startsWith(root + sep)) return deny(res, 403, "허용되지 않은 경로예요.");
  try {
    const s = await stat(file);
    if (!s.isFile()) return deny(res, 404, "파일을 찾을 수 없어요.");
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache", ...SECURITY_HEADERS });
    res.end(body);
  } catch {
    deny(res, 404, "파일을 찾을 수 없어요.");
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
  };
  const sessions = new Sessions(homeDir, api.pathEnv, api.store, api.notifier);
  const authed = (req: IncomingMessage) => sameToken(readCookie(req, COOKIE), opts.token);

  const server = createServer(async (req, res) => {
    if (!hostOk(req, port)) return deny(res, 403, "이 주소로는 들어올 수 없어요. 아틀리에가 연 주소를 쓰세요.");
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

    // 처음 접속: 주소에 실린 토큰을 쿠키로 바꾸고, 주소에서 토큰을 지운다
    const t = url.searchParams.get("t");
    if (t !== null) {
      if (!sameToken(t, opts.token)) return deny(res, 403, "접속 열쇠가 맞지 않아요. 아틀리에를 다시 실행하세요.");
      res.writeHead(302, { "Set-Cookie": tokenCookie(opts.token), Location: "/", ...SECURITY_HEADERS });
      return res.end();
    }
    // 카카오 로그인에서 돌아옴: 다른 사이트에서 넘어온 요청이라 SameSite=Strict 쿠키가 오지 않는다.
    // 쿠키 대신 우리가 만든 한 번용 state(10분)로만 확인하고, 결과만 보여 준다 (아무것도 돌려주지 않음)
    if (url.pathname === "/oauth/kakao" && req.method === "GET") {
      let ok = true, msg = "카카오톡 연결이 끝났어요. 이 창을 닫고 아틀리에로 돌아가세요.";
      try {
        if (url.searchParams.get("error")) throw new Error("카카오 로그인을 취소했거나 동의하지 않았어요.");
        await api.notifier.kakaoCallback(String(url.searchParams.get("code") ?? ""), String(url.searchParams.get("state") ?? ""));
      } catch (e) { ok = false; msg = e instanceof Error ? e.message : "카카오 로그인을 끝내지 못했어요."; }
      res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
      return res.end(`<!doctype html><meta charset="utf-8"><title>카카오톡 연결</title><body style="font:16px system-ui;padding:40px;max-width:520px;margin:auto"><h1 style="font-size:20px">${ok ? "연결됐어요" : "연결하지 못했어요"}</h1><p>${msg.replace(/[<>&"]/g, "")}</p><p><a href="/">아틀리에로 돌아가기</a></p></body>`);
    }
    if (!authed(req)) return deny(res, 403, "접속 열쇠가 없어요. 터미널에 나온 주소로 다시 여세요.");

    if (url.pathname.startsWith("/api/")) {
      if (!originOk(req, port)) return json(res, 403, { error: "다른 사이트에서 온 요청이에요." });
      // 무언가를 바꾸는 요청은 우리 화면에서 보낸 것(Origin이 있는 것)만 받는다
      const changes = req.method !== "GET" && req.method !== "HEAD";
      if (changes && !req.headers.origin) return json(res, 403, { error: "이 화면에서 보낸 요청이 아니에요." });
      return handleApi(req, res, url, { ...api, port });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return deny(res, 405, "허용되지 않은 요청이에요.");
    return serveStatic(opts.webDir, url.pathname, res);
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    // 브라우저는 WebSocket에 항상 Origin을 붙인다. 없거나 다르면 거절
    if (path !== "/ws" || !hostOk(req, port) || !req.headers.origin || !originOk(req, port) || !authed(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: "hello", version: VERSION }));
      sessions.attach(ws);
      opts.onSocket?.(ws);
    });
  });

  const restored = sessions.restore();   // 지난번에 열어 둔 창을 "쉬는 중"으로 되살린다
  return restored.then(() => new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port, "127.0.0.1", () => {
      const addr = server.address();
      port = typeof addr === "object" && addr ? addr.port : opts.port;
      ok({
        port,
        url: `http://127.0.0.1:${port}/?t=${opts.token}`,
        sessions,
        close: async () => {
          await sessions.closeAll();   // 에이전트 프로세스를 남기지 않는다
          await new Promise<void>((done) => { wss.clients.forEach((c) => c.terminate()); wss.close(); server.close(() => done()); });
        },
      });
    });
  }));
}

export const WEB_DIR = join(import.meta.dirname, "..", "web");
