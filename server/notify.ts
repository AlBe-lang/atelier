// 메신저 알림 (텔레그램·디스코드·슬랙). DESIGN.md 12.5.
// - 서버가 보낸다: 브라우저를 닫아도 "끝났어요"·"확인이 필요해요"가 간다
// - 토큰·웹훅 주소는 키체인에만 (msg:<채널>). 화면에는 연결됐는지만
// - 나가는 주소는 세 곳만 허용. 보내는 내용은 "끝났다는 사실"만 (대화 내용 없음)
import { randomBytes } from "node:crypto";
import { deleteSecret, getSecret, hasSecret, setSecret } from "./secrets.ts";
import { t } from "./i18n.ts";

export type Channel = "telegram" | "discord" | "slack" | "kakao";
export const CHANNELS: Channel[] = ["telegram", "discord", "slack", "kakao"];
const NAME = (ch: Channel): string => ch === "telegram" ? t("텔레그램") : ch === "discord" ? t("디스코드") : ch === "slack" ? t("슬랙") : t("카카오톡");

export class NotifyError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** 저장하기 전에 모양을 확인한다 (다른 주소로 새어 나가지 않게) */
export function checkValue(ch: Channel, v: string): string {
  const s = String(v ?? "").trim();
  const ok = ch === "kakao" ? /^[0-9a-f]{32}$/.test(s)
    : ch === "telegram" ? /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(s)
    : ch === "discord" ? /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d{5,30}\/[A-Za-z0-9_-]{20,100}$/.test(s)
    : /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(s);
  if (!ok) throw new NotifyError(400, ch === "kakao" ? t("REST API 키 모양이 아니에요. 카카오 개발자 앱의 'REST API 키'(32자리)를 붙여 넣어 주세요.") : ch === "telegram" ? t("봇 토큰 모양이 아니에요. BotFather가 준 '숫자:글자' 토큰을 붙여 넣어 주세요.")
    : t("{channel} 웹훅 주소 모양이 아니에요. {url} 로 시작해야 해요.", { channel: NAME(ch), url: ch === "discord" ? "https://discord.com/api/webhooks/…" : "https://hooks.slack.com/services/…" }));
  return s;
}

/** 나가는 요청은 이 세 곳만 */
export function allowedUrl(u: string): boolean {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:") return false;
    return x.hostname === "api.telegram.org" || (x.hostname === "kauth.kakao.com" && x.pathname === "/oauth/token") || (x.hostname === "kapi.kakao.com" && x.pathname.startsWith("/v2/api/talk/memo/")) || ((x.hostname === "discord.com" || x.hostname === "discordapp.com") && x.pathname.startsWith("/api/webhooks/"))
      || (x.hostname === "hooks.slack.com" && x.pathname.startsWith("/services/"));
  } catch { return false; }
}

type Fetch = (url: string, init: { method: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export class Notifier {
  private pathEnv: string;
  private fetchImpl: Fetch;
  constructor(pathEnv: string, fetchImpl?: Fetch) { this.pathEnv = pathEnv; this.fetchImpl = fetchImpl ?? (globalThis.fetch as unknown as Fetch); }

  private async req(url: string, body?: unknown, method = "POST", opt: { form?: Record<string, string>; bearer?: string } = {}) {
    if (!allowedUrl(url)) throw new NotifyError(400, t("허용되지 않은 주소예요."));
    const headers: Record<string, string> = opt.form ? { "content-type": "application/x-www-form-urlencoded;charset=utf-8" } : body ? { "content-type": "application/json" } : {};
    if (opt.bearer) headers.authorization = `Bearer ${opt.bearer}`;
    const r = await this.fetchImpl(url, { method, headers, body: opt.form ? new URLSearchParams(opt.form).toString() : body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
    let j: any = null; try { j = await r.json(); } catch { /* 웹훅은 빈 답 */ }
    return { ok: r.ok, status: r.status, json: j };
  }

  async status(): Promise<Record<Channel, boolean>> {
    const out = {} as Record<Channel, boolean>;
    for (const ch of CHANNELS) out[ch] = ch === "kakao" ? await hasSecret("msg:kakao-refresh", this.pathEnv).catch(() => false)
      : await hasSecret(`msg:${ch}`, this.pathEnv).catch(() => false) && (ch !== "telegram" || await hasSecret("msg:telegram-chat", this.pathEnv).catch(() => false));
    return out;
  }

  /** 연결: 값을 확인해 키체인에 넣는다. 텔레그램은 내 대화방 번호도 찾는다 (봇에게 먼저 말을 걸어야 함) */
  async connect(ch: Channel, value: string, secret = ""): Promise<void> {
    const v = checkValue(ch, value);
    if (ch === "kakao") {   // 카카오 앱에 클라이언트 시크릿이 켜져 있으면(새 앱 기본값) 함께 받는다
      const sc = String(secret ?? "").trim();
      if (sc && !/^[A-Za-z0-9]{20,64}$/.test(sc)) throw new NotifyError(400, t("클라이언트 시크릿 모양이 아니에요. REST API 키 수정 화면의 '카카오 로그인' 코드를 붙여 넣어 주세요."));
      await setSecret("msg:kakao-key", v, this.pathEnv);
      if (sc) await setSecret("msg:kakao-secret", sc, this.pathEnv); else await deleteSecret("msg:kakao-secret", this.pathEnv);
      return;
    }   // 로그인은 kakaoLoginUrl → 돌아온 뒤 kakaoCallback
    if (ch === "telegram") {
      const r = await this.req(`https://api.telegram.org/bot${v}/getUpdates`, undefined, "GET").catch(() => null);
      if (!r || !r.ok) throw new NotifyError(400, t("텔레그램이 이 토큰을 받지 않았어요. 토큰을 다시 확인해 주세요."));
      const chat = [...(r.json?.result ?? [])].reverse().map((u: any) => u.message?.chat?.id ?? u.my_chat_member?.chat?.id).find((id: unknown) => id !== undefined);
      await setSecret("msg:telegram", v, this.pathEnv);
      if (chat === undefined) throw new NotifyError(409, t("토큰은 저장했어요. 이제 텔레그램에서 내 봇에게 아무 말이나 한 번 보낸 뒤 다시 '연결하기'를 눌러 주세요."));
      await setSecret("msg:telegram-chat", String(chat), this.pathEnv);
      return;
    }
    await setSecret(`msg:${ch}`, v, this.pathEnv);
  }

  async disconnect(ch: Channel): Promise<void> {
    await deleteSecret(`msg:${ch}`, this.pathEnv);
    if (ch === "telegram") await deleteSecret("msg:telegram-chat", this.pathEnv);
    if (ch === "kakao") for (const n of ["msg:kakao-key", "msg:kakao-secret", "msg:kakao-refresh", "msg:kakao-exp"]) await deleteSecret(n, this.pathEnv);
  }

  /** 한 채널로 보내기. 실패하면 이유를 던진다 */
  async send(ch: Channel, text: string): Promise<void> {
    if (ch === "kakao") return this.sendKakao(text);
    const key = await getSecret(`msg:${ch}`, this.pathEnv);
    if (!key) throw new NotifyError(400, t("{channel}가 연결돼 있지 않아요.", { channel: NAME(ch) }));
    let r;
    if (ch === "telegram") {
      const chat = await getSecret("msg:telegram-chat", this.pathEnv);
      if (!chat) throw new NotifyError(400, t("텔레그램 대화방을 아직 찾지 못했어요. 봇에게 말을 건 뒤 다시 연결해 주세요."));
      r = await this.req(`https://api.telegram.org/bot${key}/sendMessage`, { chat_id: chat, text, disable_web_page_preview: true });
    } else if (ch === "discord") r = await this.req(key, { content: text, allowed_mentions: { parse: [] } });
    else r = await this.req(key, { text });
    if (!r.ok) throw new NotifyError(502, t("{channel}로 보내지 못했어요 (응답 {status}).", { channel: NAME(ch), status: r.status }));
  }

  // ---------- 카카오톡 나에게 보내기 (DESIGN 13.8) ----------
  // 로그인에서 돌아올 때는 SameSite=Strict 쿠키가 오지 않으므로, 한 번만 쓰는 무작위 state(10분)로만 확인한다
  private states = new Map<string, { at: number; redirect: string }>();
  async kakaoLoginUrl(redirect: string): Promise<string> {
    const key = await getSecret("msg:kakao-key", this.pathEnv);
    if (!key) throw new NotifyError(400, t("먼저 카카오 REST API 키를 넣어 주세요."));
    const state = randomBytes(24).toString("hex");
    const now = Date.now();
    for (const [k, v] of this.states) if (now - v.at > 600_000) this.states.delete(k);
    this.states.set(state, { at: now, redirect });
    const q = new URLSearchParams({ client_id: key, redirect_uri: redirect, response_type: "code", scope: "talk_message", state });
    return `https://kauth.kakao.com/oauth/authorize?${q}`;
  }
  async kakaoCallback(code: string, state: string): Promise<void> {
    const st = this.states.get(state);
    this.states.delete(state);
    if (!st || Date.now() - st.at > 600_000) throw new NotifyError(400, t("로그인 요청이 오래됐거나 이 화면에서 시작한 것이 아니에요. 설정에서 다시 '카카오 로그인'을 눌러 주세요."));
    const key = await getSecret("msg:kakao-key", this.pathEnv);
    if (!key || !/^[A-Za-z0-9_-]{10,512}$/.test(code)) throw new NotifyError(400, t("카카오에서 받은 값이 이상해요. 다시 시도해 주세요."));
    const r = await this.req("https://kauth.kakao.com/oauth/token", undefined, "POST", { form: await this.withKakaoSecret({ grant_type: "authorization_code", client_id: key, redirect_uri: st.redirect, code }) });
    if (!r.ok || !r.json?.access_token || !r.json?.refresh_token) throw new NotifyError(502, t("카카오 로그인을 끝내지 못했어요 (응답 {status}). Redirect URI와 동의항목 '카카오톡 메시지 전송'을 확인해 주세요.", { status: r.status }));
    await this.saveKakaoTokens(r.json);
  }
  private async withKakaoSecret(form: Record<string, string>): Promise<Record<string, string>> {
    const sc = await getSecret("msg:kakao-secret", this.pathEnv);
    return sc ? { ...form, client_secret: sc } : form;
  }
  private async saveKakaoTokens(j: any) {
    await setSecret("msg:kakao", String(j.access_token), this.pathEnv);
    if (j.refresh_token) await setSecret("msg:kakao-refresh", String(j.refresh_token), this.pathEnv);
    await setSecret("msg:kakao-exp", String(Date.now() + (Number(j.expires_in) || 3600) * 1000), this.pathEnv);
  }
  private async kakaoToken(): Promise<string> {
    const [access, exp] = [await getSecret("msg:kakao", this.pathEnv), Number(await getSecret("msg:kakao-exp", this.pathEnv))];
    if (access && exp - Date.now() > 60_000) return access;
    const [key, refresh] = [await getSecret("msg:kakao-key", this.pathEnv), await getSecret("msg:kakao-refresh", this.pathEnv)];
    if (!key || !refresh) throw new NotifyError(400, t("카카오톡이 연결돼 있지 않아요."));
    const r = await this.req("https://kauth.kakao.com/oauth/token", undefined, "POST", { form: await this.withKakaoSecret({ grant_type: "refresh_token", client_id: key, refresh_token: refresh }) });
    if (!r.ok || !r.json?.access_token) throw new NotifyError(502, t("카카오 로그인이 만료됐어요. 설정에서 다시 '카카오 로그인'을 해 주세요."));
    await this.saveKakaoTokens(r.json);
    return String(r.json.access_token);
  }
  private async sendKakao(text: string) {
    const token = await this.kakaoToken();
    const tpl = { object_type: "text", text: text.slice(0, 200), link: { web_url: "http://127.0.0.1", mobile_web_url: "http://127.0.0.1" } };
    const r = await this.req("https://kapi.kakao.com/v2/api/talk/memo/default/send", undefined, "POST", { form: { template_object: JSON.stringify(tpl) }, bearer: token });
    if (!r.ok) throw new NotifyError(502, t("카카오톡으로 보내지 못했어요 (응답 {status}). 동의항목 '카카오톡 메시지 전송'을 확인해 주세요.", { status: r.status }));
  }

  /** 연결된 모든 채널로 (하나가 실패해도 나머지는 보낸다). 보낸 채널 수 */
  async broadcast(text: string): Promise<number> {
    const st = await this.status();
    let n = 0;
    await Promise.all(CHANNELS.filter((c) => st[c]).map((c) => this.send(c, text).then(() => n++).catch(() => {})));
    return n;
  }
}

/** 보내는 글: 사실만. 폴더 이름·에이전트 이름 정도 */
export function messageFor(kind: "done" | "waiting" | "error", agentName: string, folder: string): string {
  const where = folder.split(/[\\/]/).pop() || folder;   // 맥 · 윈도우 경로 모두
  const p = { where, agent: agentName, ga: "가" };   // 조사는 따로 넘겨서 번역할 때 뺄 수 있게
  return kind === "done" ? t("[두레] {where} 폴더의 {agent}{ga} 일을 끝냈어요.", p)
    : kind === "waiting" ? t("[두레] {where} 폴더의 {agent}{ga} 내 확인을 기다려요.", p)
    : t("[두레] {where} 폴더의 {agent}에서 문제가 생겼어요.", p);
}
