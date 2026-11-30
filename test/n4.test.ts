// N4: 메신저 알림 (텔레그램·디스코드·슬랙). 진짜 키체인·진짜 메신저는 건드리지 않는다:
// 가짜 `security`(임시 파일)와 가짜 fetch(요청만 기록)로 시험한다.
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import WebSocket from "ws";
import { startServer, type Running } from "../server/main.ts";
import { allowedUrl, checkValue, messageFor } from "../server/notify.ts";

const root = mkdtempSync(join(tmpdir(), "agentdesk-n4-"));
const home = join(root, "home"); const bin = join(root, "bin"); const data = join(root, "data"); const vault = join(root, "vault.json");
mkdirSync(join(home, "빵집"), { recursive: true }); mkdirSync(bin);
writeFileSync(join(bin, "security"), `#!${process.execPath}
const fs = require("fs"); const f = ${JSON.stringify(vault)};
const v = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
const a = process.argv.slice(2); const get = (k) => a[a.indexOf(k) + 1];
const key = get("-s") + "/" + get("-a");
if (a[0] === "add-generic-password") { v[key] = get("-w"); fs.writeFileSync(f, JSON.stringify(v)); process.exit(0); }
if (a[0] === "find-generic-password") { if (!(key in v)) process.exit(44); if (a.includes("-w")) console.log(v[key]); process.exit(0); }
if (a[0] === "delete-generic-password") { delete v[key]; fs.writeFileSync(f, JSON.stringify(v)); process.exit(0); }
process.exit(1);
`);
chmodSync(join(bin, "security"), 0o755);
writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, "fake-agents", "fake-claude.ts")}" "$@"\n`);
chmodSync(join(bin, "claude"), 0o755);
const PATHENV = `${bin}:/usr/bin:/bin`;
const TG = "123456789:AAH" + "x".repeat(32);
const DC = "https://discord.com/api/webhooks/123456789012/" + "a".repeat(40);

describe("모양 확인", () => {
  test("토큰·웹훅 주소", () => {
    assert.equal(checkValue("telegram", ` ${TG} `), TG);
    assert.throws(() => checkValue("telegram", "abc"));
    assert.equal(checkValue("discord", DC), DC);
    assert.throws(() => checkValue("discord", "https://evil.example/api/webhooks/1/abc"));
    assert.ok(checkValue("slack", "https://hooks.slack.com/services/T000/B000/XXXX"));
    assert.throws(() => checkValue("slack", "http://hooks.slack.com/services/T/B/X"), "https만");
  });
  test("나가는 주소는 정해진 곳만 (카카오는 토큰·나에게 보내기 경로만)", () => {
    assert.ok(allowedUrl("https://kauth.kakao.com/oauth/token"));
    assert.ok(!allowedUrl("https://kauth.kakao.com/other"));
    assert.ok(allowedUrl("https://kapi.kakao.com/v2/api/talk/memo/default/send"));
    assert.ok(!allowedUrl("https://kapi.kakao.com/v1/user/me"));
    assert.ok(allowedUrl("https://api.telegram.org/botX/sendMessage"));
    assert.ok(allowedUrl(DC));
    assert.ok(!allowedUrl("https://discord.com/other"));
    assert.ok(!allowedUrl("https://example.com/"));
    assert.ok(!allowedUrl("http://api.telegram.org/x"));
  });
  test("보내는 글은 사실만", () => {
    assert.equal(messageFor("done", "Codex", "~/에이전트작업/빵집"), "[아틀리에] 빵집 폴더의 Codex가 일을 끝냈어요.");
  });
});

describe("서버", () => {
  const TOKEN = "n4"; let run: Running;
  const sent: { url: string; body: any; headers?: any }[] = [];
  let tgUpdates: any[] = [];
  before(async () => {
    const fetchImpl = async (url: string, init: any) => {
      let body: any = null; try { body = init.body ? JSON.parse(init.body) : null; } catch { body = Object.fromEntries(new URLSearchParams(init.body)); }
      sent.push({ url, body, headers: init.headers });
      if (url.endsWith("/getUpdates")) return { ok: true, status: 200, json: async () => ({ ok: true, result: tgUpdates }) };
      if (url === "https://kauth.kakao.com/oauth/token") return { ok: true, status: 200, json: async () => ({ access_token: body.grant_type === "refresh_token" ? "acc-2" : "acc-1", refresh_token: "ref-1", expires_in: 21599 }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    run = await startServer({ port: 0, token: TOKEN, webDir: root, homeDir: home, dataDir: data, pathEnv: PATHENV, fetchImpl });
  });
  after(async () => { await run.close(); });
  const call = (method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> => new Promise((ok, fail) => {
    const d = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port: run.port, path, method, headers: { host: `127.0.0.1:${run.port}`, cookie: `agentdesk_token=${TOKEN}`, origin: `http://127.0.0.1:${run.port}`, ...(d ? { "content-type": "application/json" } : {}) } }, (res) => {
      let s = ""; res.setEncoding("utf8"); res.on("data", (c) => (s += c)); res.on("end", () => ok({ status: res.statusCode ?? 0, json: JSON.parse(s || "null") }));
    });
    req.on("error", fail); if (d) req.write(d); req.end();
  });

  test("디스코드: 잘못된 주소는 거절, 맞으면 연결·시험 보내기, 주소는 돌려주지 않음", async () => {
    assert.deepEqual((await call("GET", "/api/notify")).json.channels, { telegram: false, discord: false, slack: false, kakao: false });
    assert.equal((await call("PUT", "/api/notify/discord", { value: "https://evil.example/x" })).status, 400);
    const r = await call("PUT", "/api/notify/discord", { value: DC });
    assert.equal(r.status, 200); assert.equal(r.json.channels.discord, true);
    assert.ok(!JSON.stringify(r.json).includes("webhooks"), "주소는 화면으로 안 감");
    assert.equal((await call("POST", "/api/notify/discord/test")).status, 200);
    const last = sent.at(-1)!;
    assert.equal(last.url, DC); assert.match(last.body.content, /시험으로 보낸 알림/);
    assert.deepEqual(last.body.allowed_mentions, { parse: [] }, "@everyone 같은 호출이 울리지 않게");
    for (const name of ["settings.json", "config.json"]) { const p = join(data, name); assert.ok(!existsSync(p) || !readFileSync(p, "utf8").includes("webhooks"), `${name}엔 없음`); }
  });

  test("텔레그램: 봇에게 말을 걸기 전이면 안내, 건 뒤엔 대화방을 찾아 연결", async () => {
    tgUpdates = [];
    const r1 = await call("PUT", "/api/notify/telegram", { value: TG });
    assert.equal(r1.status, 409); assert.match(r1.json.error, /봇에게 아무 말이나/);
    assert.equal((await call("GET", "/api/notify")).json.channels.telegram, false);
    tgUpdates = [{ message: { chat: { id: 4242 } } }];
    assert.equal((await call("PUT", "/api/notify/telegram", { value: TG })).json.channels.telegram, true);
    await call("POST", "/api/notify/telegram/test");
    const last = sent.at(-1)!;
    assert.equal(last.url, `https://api.telegram.org/bot${TG}/sendMessage`); assert.equal(last.body.chat_id, "4242");
  });

  test("일이 끝나면 연결된 메신저 모두에 사실만 보내고, 끈 알림은 보내지 않는다", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${run.port}/ws`, { headers: { cookie: `agentdesk_token=${TOKEN}`, origin: `http://127.0.0.1:${run.port}` } });
    const got: any[] = []; ws.on("message", (m) => got.push(JSON.parse(String(m))));
    await new Promise((ok) => ws.on("open", ok));
    const wait = async (f: () => boolean) => { const t = Date.now(); while (Date.now() - t < 4000 && !f()) await new Promise((r) => setTimeout(r, 20)); };
    ws.send(JSON.stringify({ t: "open", paneId: "b1", agent: "claude", folder: "~/빵집" }));
    await wait(() => got.some((m) => m.t === "opened"));
    const before = sent.length;
    ws.send(JSON.stringify({ t: "send", paneId: "b1", text: "비밀 메뉴 정리해 줘" }));
    await wait(() => sent.length >= before + 2);
    const news = sent.slice(before);
    assert.equal(news.length, 2, "디스코드·텔레그램");
    for (const n of news) {
      const text = n.body.content ?? n.body.text;
      assert.equal(text, "[아틀리에] 빵집 폴더의 Claude Code가 일을 끝냈어요.");
      assert.ok(!JSON.stringify(n.body).includes("비밀 메뉴"), "대화 내용은 안 보냄");
    }
    await call("PUT", "/api/settings", { settings: { notifyDone: false } });
    const before2 = sent.length;
    ws.send(JSON.stringify({ t: "send", paneId: "b1", text: "하나 더" }));
    await wait(() => got.filter((m) => m.e?.status === "done").length >= 2);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(sent.length, before2, "끝남 알림을 끄면 보내지 않음");
    ws.close();
  });

  test("카카오톡: REST 키 → 로그인 주소 → 돌아오기(쿠키 없이 state로만, 한 번만) → 보내기 → 만료되면 자동 갱신", async () => {
    assert.equal((await call("PUT", "/api/notify/kakao", { value: "짧음" })).status, 400);
    const KEY = "0123456789abcdef0123456789abcdef";
    const r = await call("PUT", "/api/notify/kakao", { value: KEY });
    assert.equal(r.status, 200); assert.equal(r.json.channels.kakao, false, "로그인 전에는 연결 안 됨");
    const login = (await call("GET", "/api/notify/kakao/login")).json.url;
    const u = new URL(login);
    assert.equal(u.origin + u.pathname, "https://kauth.kakao.com/oauth/authorize");
    assert.equal(u.searchParams.get("client_id"), KEY); assert.equal(u.searchParams.get("scope"), "talk_message");
    assert.equal(u.searchParams.get("redirect_uri"), `http://127.0.0.1:${run.port}/oauth/kakao`);
    const state = u.searchParams.get("state")!;
    // 카카오에서 돌아오는 요청: 쿠키 없음 (SameSite=Strict)
    const back = (q: string): Promise<{ status: number; body: string }> => new Promise((ok, fail) => {
      const req = request({ host: "127.0.0.1", port: run.port, path: `/oauth/kakao?${q}`, method: "GET", headers: { host: `127.0.0.1:${run.port}` } }, (res) => { let s = ""; res.setEncoding("utf8"); res.on("data", (c) => (s += c)); res.on("end", () => ok({ status: res.statusCode ?? 0, body: s })); });
      req.on("error", fail); req.end();
    });
    assert.equal((await back(`code=abcdefghij12&state=wrong`)).status, 400, "모르는 state는 거절");
    const ok = await back(`code=abcdefghij12&state=${state}`);
    assert.equal(ok.status, 200); assert.match(ok.body, /연결됐어요/);
    assert.ok(!ok.body.includes("acc-1"), "토큰은 화면에 안 나옴");
    const tok = sent.find((x) => x.url === "https://kauth.kakao.com/oauth/token")!;
    assert.equal(tok.body.grant_type, "authorization_code"); assert.equal(tok.body.client_id, KEY);
    assert.equal((await back(`code=abcdefghij12&state=${state}`)).status, 400, "같은 state는 한 번만");
    assert.equal((await call("GET", "/api/notify")).json.channels.kakao, true);
    await call("POST", "/api/notify/kakao/test");
    const memo = sent.at(-1)!;
    assert.equal(memo.url, "https://kapi.kakao.com/v2/api/talk/memo/default/send");
    assert.equal(memo.headers.authorization, "Bearer acc-1");
    assert.match(JSON.parse(memo.body.template_object).text, /시험으로 보낸 알림/);
    // 만료 → 리프레시 토큰으로 갱신 후 보냄
    const v = JSON.parse(readFileSync(vault, "utf8")); v["agentdesk/msg:kakao-exp"] = "0"; writeFileSync(vault, JSON.stringify(v));
    await call("POST", "/api/notify/kakao/test");
    assert.ok(sent.some((x) => x.body?.grant_type === "refresh_token"));
    assert.equal(sent.at(-1)!.headers.authorization, "Bearer acc-2");
    await call("DELETE", "/api/notify/kakao");
    assert.ok(!readFileSync(vault, "utf8").includes("ref-1"), "끊으면 토큰도 지움");
  });

  test("카카오톡: 클라이언트 시크릿이 있으면 토큰 요청에 붙이고, 끊으면 지운다", async () => {
    const KEY = "0123456789abcdef0123456789abcdef", SEC = "SecretCode1234567890abcdXYZ";
    assert.equal((await call("PUT", "/api/notify/kakao", { value: KEY, secret: "짧음!" })).status, 400);
    assert.equal((await call("PUT", "/api/notify/kakao", { value: KEY, secret: SEC })).status, 200);
    const state = new URL((await call("GET", "/api/notify/kakao/login")).json.url).searchParams.get("state")!;
    assert.ok(!JSON.stringify((await call("GET", "/api/notify")).json).includes(SEC), "시크릿은 화면으로 안 돌아옴");
    const n = sent.length;
    await new Promise<void>((ok, fail) => {
      const req = request({ host: "127.0.0.1", port: run.port, path: `/oauth/kakao?code=abcdefghij12&state=${state}`, method: "GET", headers: { host: `127.0.0.1:${run.port}` } }, (res) => { res.resume(); res.on("end", ok); });
      req.on("error", fail); req.end();
    });
    const tok = sent.slice(n).find((x) => x.url === "https://kauth.kakao.com/oauth/token")!;
    assert.equal(tok.body.client_secret, SEC);
    await call("DELETE", "/api/notify/kakao");
    assert.ok(!readFileSync(vault, "utf8").includes(SEC), "끊으면 시크릿도 지움");
  });

  test("끊으면 키체인에서 지운다", async () => {
    const r = await call("DELETE", "/api/notify/discord");
    assert.equal(r.json.channels.discord, false);
    assert.ok(!readFileSync(vault, "utf8").includes("webhooks"));
  });
});
