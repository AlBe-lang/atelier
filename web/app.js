(() => {
  "use strict";
  const M = window.MOCK;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const MOD = isMac ? "⌘" : "Ctrl";
  if (!isMac) $$("kbd.mod").forEach((k) => (k.textContent = "Ctrl"));

  /* ---------- 설정 ---------- */
  const DEFAULTS = {
    theme: "system", font: "dm", size: 14, leading: 1.55, density: "cozy", cAccent: "#1f1c2e",
    visual: "diagram", when: "auto", reduceMotion: false, agentColors: {}, agentAuth: {}, agentPerm: {}, customAgents: [],
    notifyDone: true, notifyWait: true, notifySound: false, notifyWhen: "away", notifyContent: "fact", channels: {},
    layout: { groups: [], pg: {} },
    rules: M.rules,   // 모든 에이전트에게 하는 말 (새로 여는 창부터)   // 묶음 구성 (어떤 창이 어떤 묶음인지). 서버로 켰을 때만 씀
    model: ""   // 비워 두면 각 에이전트의 기본 모델 (시험할 때만 haiku 등을 넣음)
  };
  /* DM Sans에는 한글이 없어서 한글은 프리텐다드로 이어진다 (두 글꼴 모두 index.html에서 불러옴) */
  const FONTS = {
    dm: [null, "'DM Sans', 'Pretendard Variable', Pretendard"],
    pretendard: [null, "'Pretendard Variable', Pretendard"],
    plex: ["https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+KR:wght@400;500;600;700&display=swap", "'IBM Plex Sans KR'"],
    noto: ["https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700&display=swap", "'Noto Sans KR'"],
    gowun: ["https://fonts.googleapis.com/css2?family=Gowun+Dodum&display=swap", "'Gowun Dodum'"],
    myeongjo: ["https://fonts.googleapis.com/css2?family=Nanum+Myeongjo:wght@400;700;800&display=swap", "'Nanum Myeongjo'"]
  };
  /* 권한 방식: 고정하지 않고 에이전트마다 고른다 */
  const PERM_MODES = [
    { id: "ask",     name: "매번 묻기",               note: "파일을 고치거나 명령을 실행할 때마다 물어봐요. 처음엔 이걸 권해요" },
    { id: "edits",   name: "파일 수정은 알아서",       note: "작업 폴더 안 파일은 묻지 않고 고치고, 명령 실행은 물어봐요" },
    { id: "auto",    name: "알아서 판단",             note: "에이전트가 위험하지 않다고 본 일은 묻지 않아요. 묻지 않은 일은 이 화면이 막을 수 없어요" },
    { id: "plan",    name: "계획만 세우기",           note: "읽기만 하고 아무것도 바꾸지 않아요. 무엇을 할지 먼저 보고 싶을 때" },
    { id: "machine", name: "이 컴퓨터의 설정 따르기", note: "터미널에서 쓰던 그 에이전트의 설정을 그대로 써요. 자동 허용 규칙도 함께 따라와요" }
  ];
  const KEY = "agentdesk.settings.v4";
  let S = structuredClone(DEFAULTS);
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (_) {}
  /* 설정은 이 브라우저(빠르게)와 서버(~/.agentdesk/settings.json, 오래 보관) 둘 다에 둔다 */
  let saveTimer = null;
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {}
    if (location.protocol !== "http:" && location.protocol !== "https:") return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { model, ...settings } = S;   // 시험용 모델 설정은 서버에 남기지 않는다
      fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ settings }) }).catch(() => {});
    }, 400);
  };
  const perm = (id) => S.agentPerm[id] || "ask";
  const auth = (id) => S.agentAuth[id] || "sub";

  /* 서버와 이야기하기. 파일을 더블클릭해 열었을 때(file://)는 서버가 없으니 가짜 데이터로 */
  const API = location.protocol === "http:" || location.protocol === "https:";
  /* 서버 설정을 받은 뒤에 묶음 구성을 되살린다 */
  let settingsReadyDone; const settingsReady = new Promise((ok) => (settingsReadyDone = ok));
  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (_) {}
    if (!r.ok) throw new Error(j?.error || `요청이 실패했어요 (${r.status})`);
    return j;
  }
  let serverAgents = null;   // 서버가 찾은 에이전트 (설치 여부·버전 포함)
  async function loadAgents(refresh) {
    if (!API) return;
    try { serverAgents = (await api("GET", "/api/agents" + (refresh ? "?refresh=1" : ""))).agents; }
    catch (e) { toast(`에이전트 목록을 불러오지 못했어요. ${e.message}`); }
  }

  /* 에이전트 목록 = 찾은 것 + 직접 추가한 것 */
  const agents = () => serverAgents || [...M.agents, ...S.customAgents];
  const agent = (id) => agents().find((a) => a.id === id) || { id, name: id, color: "#667085", link: "?" };
  const color = (id) => S.agentColors[id] || agent(id).color;
  /* 지금 대화할 수 있는 에이전트: 서버가 알려 준다 (전용 연결·ACP). 나머지는 고를 수 없게 한 줄로만 알린다 */
  const canTalk = (a) => a.installed !== false && (!API || !!a.talk) && !(a.apiOnly && auth(a.id) !== "api");

  const isDark = () => S.theme === "dark" || (S.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  function applySettings() {
    const root = document.documentElement;
    if (S.theme === "system") delete root.dataset.theme; else root.dataset.theme = S.theme;
    root.dataset.density = S.density;
    root.dataset.motion = S.reduceMotion ? "reduce" : "full";
    const f = FONTS[S.font] || FONTS.dm;
    $("#font-link").href = f[0] || "";
    root.style.setProperty("--font", `${f[1]}, system-ui, sans-serif`);
    root.style.setProperty("--fs", S.size + "px");
    root.style.setProperty("--lh", S.leading);
    // 버튼 색: 기본값이면 테마의 주 버튼 색(어두운 테마에서도 보이게), 바꿨으면 그 색
    if (S.cAccent && S.cAccent !== DEFAULTS.cAccent) { root.style.setProperty("--accent-btn", S.cAccent); root.style.setProperty("--accent-ink", "#fff"); } else { root.style.removeProperty("--accent-btn"); root.style.removeProperty("--accent-ink"); }
  }

  /* ---------- 상태 ---------- */
  // view: "home" | "pane:<id>" | "<묶음 id>"
  const state = {
    panes: API ? [] : structuredClone(M.panes), groups: API ? [] : structuredClone(M.groups),
    view: "home", maxId: null, selected: new Set(), nextId: 10, query: ""
  };
  const STATUS = { idle: "기다리는 중", working: "일하는 중", waiting: "내 확인이 필요해요", done: "끝났어요", error: "문제가 생겼어요" };
  const STATUS_SHORT = { idle: "대기", working: "일하는 중", waiting: "확인 필요", done: "끝남", error: "문제 생김" };
  /* 서버가 다시 켜진 뒤 아직 말을 안 보낸 창 = 쉬는 중 (말을 보내면 지난 대화에 이어서 다시 실행) */
  const stShort = (p) => (p.resting && p.status !== "error" ? "쉬는 중" : STATUS_SHORT[p.status]);
  const stLong = (p) => (p.resting && p.status !== "error" ? "쉬는 중이에요. 말을 보내면 지난 대화에 이어서 해요" : STATUS[p.status]);
  const WAY = { split: "역할 분담", together: "같이" };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function md(src) {
    // [이름](주소) 링크는 이름만 보인다 (file:// 같은 주소는 눌러도 열리지 않으니 글자로만)
    const inline = (t) => esc(t.replace(/\[([^\]\n]+)\]\((?:file|https?):\/\/[^)\s]+\)/g, "`$1`")).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`(.+?)`/g, "<code>$1</code>");
    let out = "", list = false;
    for (const l of src.split("\n")) {
      if (/^- /.test(l)) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inline(l.slice(2))}</li>`; continue; }
      if (list) { out += "</ul>"; list = false; }
      if (l.trim()) out += `<p>${inline(l)}</p>`;
    }
    return out + (list ? "</ul>" : "");
  }
  const plain = (src) => src.replace(/\[([^\]\n]+)\]\((?:file|https?):\/\/[^)\s]+\)/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1").replace(/`(.+?)`/g, "$1");
  const base = (p) => p.split("/").pop();
  /* 받침에 따라 조사 고르기: josa("텔레그램", "을", "를") → "텔레그램을". "으로"는 ㄹ 받침이면 "로" */
  function josa(word, withFinal, without) {
    const c = word.charCodeAt(word.length - 1) - 0xac00;
    if (c < 0 || c > 11171) return word + without;
    const fin = c % 28;
    if (withFinal === "으로" && fin === 8) return word + "로";
    return word + (fin ? withFinal : without);
  }
  const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const findPane = (id) => state.panes.find((p) => p.id === id);
  const findGroup = (id) => state.groups.find((g) => g.id === id);
  const members = (g) => state.panes.filter((p) => p.group === g.id);
  const soloPanes = () => state.panes.filter((p) => !p.group);
  const pendingList = () => {
    const out = [];
    state.panes.forEach((p) => p.messages.forEach((m) => (m.blocks || []).forEach((b) => { if (b.type === "permission" && !b.decided) out.push({ p, b }); })));
    return out;
  };
  function roleOf(p) {
    const g = p.group && findGroup(p.group);
    if (!g) return "혼자 작업";
    if (g.way === "together") return "같이 만들기";
    return g.maker === p.id ? "만들기 담당" : p.live ? "검토만 · 읽기 전용" : "검토만";
  }
  /* 진행률: 마지막 흐름 블록의 끝난 단계 수. 흐름이 없으면 상태로 */
  function progressOf(p) {
    let flow = null;
    p.messages.forEach((m) => (m.blocks || []).forEach((b) => { if (b.type === "flow") flow = b; }));
    if (flow) {
      const done = flow.steps.filter((s) => s.s === "done").length;
      return { pct: p.status === "done" && !flow.steps.some((s) => s.s === "todo") ? 100 : Math.round((done / flow.steps.length) * 100), label: `${flow.steps.length}단계 중 ${done}단계` };
    }
    return null;   // 흐름도가 없으면 진행률을 지어내지 않는다
  }

  /* 에이전트는 사람처럼: 이름 첫 글자 + 자기 색 */
  /* 사이드바 표시: 폴더 이름 첫 글자 + 에이전트 색 (같은 에이전트 창이 여러 개여도 구별되게) */
  const folderMark = (p) => `<span class="avatar" style="--agent:${color(p.agent)}" aria-hidden="true">${esc((base(p.folder).replace(/^[^A-Za-z0-9가-힣]*/, "")[0] || "?").toUpperCase())}</span>`;
  const avatar = (id, cls = "") => `<span class="avatar ${cls}" style="--agent:${color(id)}" aria-hidden="true">${esc(agent(id).name.replace(/^[^A-Za-z가-힣]*/, "").slice(0, 1).toUpperCase())}</span>`;
  const ICON = {
    close: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    expand: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5l-4.5 4.5M2.5 13.5l4.5-4.5"/></svg>',
    shrink: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5l4-4M6.5 9.5l-4 4"/></svg>',
    check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>',
    arrowOut: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 11l6-6M6 5h5v5"/></svg>',
    arrowIn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11 5l-6 6M10 11H5V6"/></svg>',
    home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/></svg>',
    menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>',
    folder: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.8 2H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z"/></svg>',
    link: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9"/></svg>',
    unlink: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11.5 4.7l.9-.9a3 3 0 0 1 4.2 4.2l-2.6 2.6M8.5 15.3l-.9.9a3 3 0 0 1-4.2-4.2l2.6-2.6M3 3l14 14"/></svg>'
  };

  /* ---------- 블록 그리기 (모델은 짧은 명세, 그림은 화면이) ---------- */
  const STEP = { done: "끝남", doing: "하는 중", todo: "남음" };
  function renderBlock(b) {
    const vis = S.visual;
    const anim = vis === "motion" && !S.reduceMotion ? " animate" : "";
    switch (b.type) {
      case "text": return renderText(b.md);
      case "tool": return `<p class="b-tool">${ICON.gear}${esc(b.summary)}</p>`;
      case "auto": return `<p class="b-tool auto">${ICON.check}${esc(b.summary)}</p>`;
      case "error": return `<p class="b-error" role="alert">${esc(b.message)}</p>`;
      case "note": return `<p class="b-note">${esc(b.text)}</p>`;
      case "context": return `<details class="b-context"><summary>다른 창 소식을 같이 보냈어요</summary><p>${esc(b.text).replace(/\n/g, "<br>")}</p></details>`;
      case "review": return b.ok
        ? `<div class="b-review ok">${ICON.check}<strong>검토: 좋아요</strong></div>`
        : `<div class="b-review fix"><strong>검토: 고칠 것 ${b.fixes.length}개</strong><ul>${b.fixes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
      case "flow":
        if (vis === "text") return `<ol class="b-plain">${b.steps.map((s) => `<li>${esc(s.t)} (${STEP[s.s]})</li>`).join("")}</ol>`;
        return `<ol class="b-flow${anim}" aria-label="진행 단계">${b.steps.map((s, i) =>
          `<li class="st-${s.s}" style="--i:${i}"><span class="dot" aria-hidden="true"></span><span class="t">${esc(s.t)}</span><span class="s">${STEP[s.s]}</span></li>`).join("")}</ol>`;
      case "bars": {
        const max = Math.max(...b.items.map((x) => x.v));
        if (vis === "text") return `<ul class="b-plain">${b.items.map((x) => `<li>${esc(x.t)}: ${x.v}${esc(b.unit)}</li>`).join("")}</ul>`;
        return `<div class="b-bars${anim}">${b.items.map((x, i) =>
          `<div class="bar" style="--i:${i}"><span class="t">${esc(x.t)}</span><span class="track"><span class="fill" style="--w:${(x.v / max) * 100}%"></span></span><span class="v">${x.v}${esc(b.unit)}</span></div>`).join("")}</div>`;
      }
      case "table":
        return `<div class="b-table"><table><thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) =>
          `<tr>${r.map((c, i) => i === 1 ? `<td><span class="tag ${c === "좋아요" ? "ok" : "fix"}">${esc(c)}</span></td>` : `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      case "files":
        return `<div class="b-files"><p class="cap">바뀐 파일</p><ul>${b.items.map((f) =>
          `<li><code>${esc(f.name)}</code><span>${esc(f.change)}</span></li>`).join("")}</ul>${b.preview ? `<button type="button" class="btn small" data-act="preview" data-file="${esc(b.items[0].name)}">결과 미리보기</button>` : ""}</div>`;
      case "handoff": {
        const o = agent(b.other);
        return `<div class="b-handoff ${b.dir}">
          <p class="ho-head">${b.dir === "out" ? ICON.arrowOut : ICON.arrowIn}${avatar(b.other, "xs")}<span><strong>${esc(o.name)}</strong>${b.dir === "out" ? "에게 보냄" : "에게서 받음"}</span></p>
          <p>${esc(b.text)}</p></div>`;
      }
      case "permission": {
        if (b.decided === "expired") return `<p class="b-decided expired" title="서버가 다시 켜져서 이 질문은 취소됐어요. 필요하면 다시 부탁해 주세요">${ICON.close}취소됨: ${esc(b.title)}</p>`;
        if (b.decided) return `<p class="b-decided ${b.decided}">${b.decided === "allow" ? ICON.check + "허용함" : ICON.close + "거부함"}: ${esc(b.title)}</p>`;
        const level = b.level || (b.danger ? "danger" : "caution");
        const canAlways = b.canAlways ?? !b.danger;
        return `<div class="b-perm ${level}${b.danger ? " danger" : ""}" id="${b.id}" tabindex="-1">
          ${level === "danger" ? '<p class="perm-level">되돌리기 어려운 일이에요</p>' : ""}
          <p class="perm-title">${esc(b.title)}</p>
          <details><summary>자세히</summary>
            <p>${esc(b.plain)}</p>
            ${b.reasons?.length ? `<ul class="perm-reasons">${b.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
            <code>${esc(b.cmd)}</code></details>
          <div class="perm-btns">
            <button type="button" class="btn ${b.danger ? "danger-outline" : "primary"}" data-act="allow" data-perm="${b.id}">${b.danger ? "그래도 허용" : "허용"}</button>
            <button type="button" class="btn" data-act="deny" data-perm="${b.id}">거부</button>
            ${canAlways ? `<button type="button" class="btn link" data-act="always" data-perm="${b.id}" title="이 폴더에서 같은 일은 다음부터 묻지 않아요">항상 허용</button>` : ""}
          </div>
</div>`;
      }
    }
    return "";
  }
  /* 에이전트 글 안의 ```agentdesk-flow …``` 같은 짧은 명세를 화면 부품으로 바꾼다. 쓰는 중이라 아직 닫히지 않은 블록은 글로 둔다 */
  function renderText(src) {
    const out = [];
    const re = /```([\w-]*)\n([\s\S]*?)```/g;
    let last = 0, m;
    while ((m = re.exec(src))) {
      if (m.index > last) out.push(`<div class="b-text">${md(src.slice(last, m.index))}</div>`);
      const kind = m[1].startsWith("agentdesk-") ? m[1].slice(10) : null;
      let html = null;
      if (kind === "review") {
        try { const j = JSON.parse(m[2]); const fixes = Array.isArray(j.fixes) ? j.fixes.filter((x) => typeof x === "string") : []; html = renderBlock({ type: "review", ok: j.ok === true && !fixes.length, fixes }); } catch (_) {}
      }
      if (kind === "flow" || kind === "bars") {
        try {
          const spec = JSON.parse(m[2]);
          if (kind === "flow" && Array.isArray(spec.steps)) html = renderBlock({ type: "flow", steps: spec.steps.filter((x) => x && typeof x.t === "string" && ["done", "doing", "todo"].includes(x.s)) });
          if (kind === "bars" && Array.isArray(spec.items)) html = renderBlock({ type: "bars", unit: String(spec.unit ?? ""), items: spec.items.filter((x) => x && typeof x.t === "string" && Number.isFinite(x.v)) });
        } catch (_) {}
      }
      out.push(html || `<pre class="b-code"><code>${esc(m[2])}</code></pre>`);
      last = re.lastIndex;
    }
    if (last < src.length) out.push(`<div class="b-text">${md(src.slice(last))}</div>`);
    return out.join("");
  }
  function renderMsg(m) {
    if (m.who === "me") return `<div class="msg me">${m.toGroup ? '<p class="to-group">묶음 전체에</p>' : ""}<p>${esc(m.text)}</p></div>`;
    if (m.who === "shared") return `<div class="msg shared"><p class="sh-head">내가 ${esc(agent(m.from).name)}에게 한 말</p><p>${esc(m.text)}</p></div>`;
    return `<div class="msg agent">${m.blocks.map(renderBlock).join("")}</div>`;
  }

  /* ---------- 홈: 대시보드 ---------- */
  const matches = (p) => {
    const q = state.query.trim().toLowerCase();
    if (!q) return true;
    return [agent(p.agent).name, p.folder, ...p.messages.map((m) => m.text || (m.blocks || []).map((b) => b.md || b.title || "").join(" "))].join(" ").toLowerCase().includes(q);
  };
  function renderHome() {
    const d = new Date();
    $("#today").textContent = `${d.getMonth() + 1}월 ${d.getDate()}일`;
    const ps = state.panes;
    const n = (st) => ps.filter((p) => p.status === st).length;
    $("#status-line").parentElement.hidden = !ps.length;   // 창이 없으면 0·0·0 숫자 줄은 숨긴다
    $("#status-line").innerHTML = [
      [n("working"), "일하는 중"], [n("waiting"), "확인 필요"], [ps.length, "전체 작업 창"]
    ].map(([v, t]) => `<div class="item-status"><span class="status-number num">${v}</span><span class="status-type">${t}</span></div>`).join("");
    const boxes = $("#boxes");
    const list = ps.filter(matches);
    if (!ps.length && !state.query.trim()) { boxes.innerHTML = welcome(); return; }
    boxes.innerHTML = list.length ? list.map(renderBox).join("")
      : `<div class="boxes-empty"><p>"${esc(state.query.trim())}"이(가) 들어간 작업 창이 없어요.</p>
         <button class="btn" data-act="clear-search">찾기 지우기</button></div>`;
  }
  /* 처음 쓰는 사람: 빈 판 대신 시작 순서 세 칸 (단계라서 번호를 씀) */
  function welcome() {
    const ready = agents().filter(canTalk);
    return `<section class="welcome" aria-label="시작하기">
      <h2 class="welcome-title">에이전트에게 첫 일을 맡겨 보세요</h2>
      <p class="welcome-sub">작업 창 하나에 에이전트 하나가 한 폴더에서 일해요. 파일을 고치거나 명령을 실행하기 전에는 꼭 물어봐요.</p>
      <ol class="welcome-steps">
        <li><span class="ws-n">1</span><strong>에이전트 고르기</strong><span class="ws-d">${API && !serverAgents ? "이 컴퓨터의 에이전트를 찾는 중이에요…" : ready.length ? `이 컴퓨터에서 바로 쓸 수 있어요: ${ready.map((a) => `<span class="ws-agent">${avatar(a.id, "xs")}${esc(a.name)}</span>`).join("")}` : "설치된 에이전트를 찾지 못했어요. 설정 → 에이전트에서 다시 찾기"}</span></li>
        <li><span class="ws-n">2</span><strong>폴더 정하기</strong><span class="ws-d">새 폴더를 만들거나 있는 폴더를 골라요. 에이전트는 그 폴더 안에서만 일해요.</span></li>
        <li><span class="ws-n">3</span><strong>부탁하기</strong><span class="ws-d">"메뉴판 웹페이지 만들어 줘"처럼 쉬운 말로 적어요. 묻는 일이 있으면 허용·거부만 누르면 돼요.</span></li>
      </ol>
      <button type="button" class="btn primary" data-act="new">새 작업 창 열기</button>
    </section>`;
  }
  function renderBox(p) {
    const a = agent(p.agent);
    const pr = progressOf(p);
    const g = p.group && findGroup(p.group);
    const people = g ? members(g) : [p];
    const sel = state.selected.has(p.id);
    return `<div class="project-box-wrapper">
      <article class="project-box${sel ? " selected" : ""}" data-id="${p.id}" data-status="${p.status}" style="--agent:${color(p.agent)}" tabindex="0" aria-label="${esc(a.name)}, ${esc(base(p.folder))}, ${stLong(p)}">
        <div class="project-box-header">
          <span>오늘 ${esc(p.updated || "")}</span>
        </div>
        <div class="project-box-content-header">
          <p class="box-content-header">${esc(base(p.folder))}</p>
          <p class="box-content-subheader">${esc(a.name)}, ${roleOf(p)}</p>
        </div>
        ${pr ? `<div class="box-progress-wrapper">
          <p class="box-progress-header">진행 <span>${pr.label}</span></p>
          <div class="box-progress-bar"><span class="box-progress" style="width:${pr.pct}%"></span></div>
          <p class="box-progress-percentage num">${pr.pct}%</p>
        </div>` : ""}
        <div class="project-box-footer">
          <div class="participants">
            ${people.map((q) => avatar(q.agent, "sm")).join("")}
          </div>
          <div class="days-left">${stShort(p)}</div>
        </div>
      </article></div>`;
  }

  /* ---------- 작업 창 화면 ---------- */
  function workPanes() {
    if (state.view.startsWith("pane:")) { const p = findPane(state.view.slice(5)); return p ? [p] : []; }
    const g = findGroup(state.view); return g ? members(g) : [];
  }
  function paneNotes(p) {
    let out = "";
    const g = p.group && findGroup(p.group);
    if (g && g.way === "together") {
      const same = members(g).filter((q) => q.folder === p.folder);
      if (same.length > 1) out += same[0] === p ? `<span class="note">지금 고치는 차례</span>` : `<span class="note">차례 기다리는 중</span>`;
    }
    if (!g) {
      const others = soloPanes().filter((q) => q !== p && q.folder === p.folder);
      if (others.length) out += `<span class="note warn">같은 폴더를 ${esc(others.map((o) => agent(o.agent).name).join(", "))}도 써요. 묶어 두면 안전해요</span>`;
    }
    if (perm(p.agent) !== "ask") out += `<span class="note">권한: ${PERM_MODES.find((m) => m.id === perm(p.agent)).name}</span>`;
    return out;
  }
  function renderPane(p) {
    const a = agent(p.agent);
    const isMax = state.maxId === p.id;
    const sel = state.selected.has(p.id);
    const notes = paneNotes(p);
    return `<article class="pane${isMax ? " max" : ""}${sel ? " selected" : ""}" data-id="${p.id}" data-status="${p.status}" style="--agent:${color(p.agent)}" aria-label="${esc(a.name)} 작업 창">
      <header class="pane-head">
        ${avatar(p.agent)}
        <div class="who">
          <h2 class="agent-name">${esc(a.name)}</h2>
          ${p.group ? `<p class="meta"><span>${roleOf(p)}</span><span class="folder" title="${esc(p.folder)}">${ICON.folder}<span class="clip">${esc(base(p.folder))}</span></span></p>` : ""}
        </div>
        <p class="status" role="status" title="${stLong(p)}"><span class="dot" aria-hidden="true"></span>${stShort(p)}</p>
        <div class="pane-tools">
          ${p.group
            ? `<button type="button" class="icon-btn" data-act="leave" aria-label="묶음에서 빼기" title="묶음에서 빼기">${ICON.unlink}</button>`
            : `<button type="button" class="icon-btn" data-act="select" aria-pressed="${sel}" aria-label="묶을 창으로 고르기" title="묶을 창으로 고르기 (${MOD}+클릭)">${ICON.link}</button>`}
          ${workPanes().length > 1 ? `<button type="button" class="icon-btn" data-act="max" aria-label="${isMax ? "원래 크기로" : "크게 보기"}" title="${isMax ? "원래 크기로" : "크게 보기"}">${isMax ? ICON.shrink : ICON.expand}</button>` : ""}
          <button type="button" class="icon-btn" data-act="close" aria-label="작업 창 닫기" title="작업 창 닫기">${ICON.close}</button>
        </div>
      </header>
      ${notes ? `<div class="pane-notes">${notes}</div>` : ""}
      <div class="msgs">${p.messages.map(renderMsg).join("") || `<p class="empty">아직 대화가 없어요. 아래에 부탁할 일을 적어 보세요.</p>`}</div>
      <form class="composer">
        <textarea rows="2" placeholder="${esc(a.name)}에게 부탁하기" aria-label="${esc(a.name)}에게 보낼 내용"></textarea>
        <button class="btn" type="submit">보내기</button>
      </form>
      ${p.tokens ? `<footer class="pane-foot">이번 대화 약 ${p.tokens.toLocaleString("ko-KR")} 토큰</footer>` : ""}
    </article>`;
  }
  function renderWork() {
    const g = findGroup(state.view);
    const list = workPanes();
    const h = $("#work-title");
    if (h.contentEditable !== "plaintext-only") h.textContent = g ? g.name : list[0] ? base(list[0].folder) : "";
    h.title = !g && list[0] ? list[0].folder : "";
    renderGroupBar(g);
    const box = $("#panes");
    const scrolls = {}, drafts = {};
    const focusedId = document.activeElement?.matches?.(".composer textarea") ? document.activeElement.closest(".pane").dataset.id : null;
    const atBottom = {};
    $$(".pane", box).forEach((el) => {
      const m = $(".msgs", el);
      scrolls[el.dataset.id] = m.scrollTop;
      atBottom[el.dataset.id] = m.scrollHeight - m.scrollTop - m.clientHeight < 80;   // 맨 아래를 보고 있었으면 새 내용을 따라간다
      drafts[el.dataset.id] = $(".composer textarea", el).value;
    });
    if (state.maxId && !list.some((p) => p.id === state.maxId)) state.maxId = null;
    box.classList.toggle("has-max", !!state.maxId);
    box.classList.toggle("single", list.length === 1);
    box.innerHTML = list.map(renderPane).join("");
    fitCols();
    $$(".pane", box).forEach((el) => {
      const m = $(".msgs", el);
      m.scrollTop = !(el.dataset.id in scrolls) || atBottom[el.dataset.id] ? m.scrollHeight : scrolls[el.dataset.id];
      const ta = $(".composer textarea", el);
      if (drafts[el.dataset.id]) ta.value = drafts[el.dataset.id];
      if (focusedId === el.dataset.id) ta.focus({ preventScroll: true });
    });
  }
  function renderGroupBar(g) {
    const bar = $("#view-bar");
    if (!g) { bar.innerHTML = ""; delete bar.dataset.key; bar.hidden = true; return; }
    bar.hidden = false;
    const ms = members(g);
    const folders = [...new Set(ms.map((p) => p.folder))];
    const makerFolder = (findPane(g.maker) || ms[0]).folder;
    // 막대 내용이 그대로면 다시 그리지 않는다 (입력 중인 글자·포커스 유지)
    const run = (state.runs || {})[g.id];
    const key = JSON.stringify([g, ms.map((p) => [p.id, p.agent, p.folder]), S.agentColors, run]);
    if (bar.dataset.key === key) return;
    bar.dataset.key = key;
    const draft = $(".gcompose input", bar)?.value || "";
    const open = $(".gset", bar)?.open ? " open" : "";
    const wayLine = g.way === "split" ? `${esc(agent((findPane(g.maker) || ms[0]).agent).name)}만 파일을 고쳐요` : "모두 같이 고쳐요";
    bar.innerHTML = `<div class="gbar">
      <div class="gbar-main">
        <span class="gbar-sum">${ICON.folder}${folders.length === 1 ? esc(base(folders[0])) : `각자 폴더 ${folders.length}개`}<span class="gbar-way">${WAY[g.way]}: ${wayLine}</span>${run && g.way === "split" ? `<span class="gbar-run${run.step === "stopped" ? " stop" : ""}">${{ make: "만드는 중", fix: "고치는 중", review: "검토 중", "await-review": "검토 기다림", stopped: "상한에서 멈춤", passed: "검토 통과" }[run.step] || ""} · 주고받기 ${run.round}/${run.limit?.rounds ?? 2}</span>` : ""}</span>
        <span class="gbar-acts">
        ${run?.step === "stopped" ? '<button type="button" class="btn small primary" data-act="group-continue">계속하기</button>' : ""}
        ${g.way === "split" && g.auto === false && ms.some((p) => p.live) && (!run || run.step === "await-review" || run.step === "passed") ? '<button type="button" class="btn small" data-act="group-review">검토 맡기기</button>' : ""}
        <details class="gset"${open}>
          <summary class="btn small">묶음 설정</summary>
          <div class="gset-body">
            <div class="seg" role="group" aria-label="같이 일하는 방식">
              ${Object.entries(WAY).map(([k, v]) => `<button type="button" data-act="way" data-way="${k}" aria-pressed="${g.way === k}">${v}</button>`).join("")}
            </div>
            ${g.way === "split" ? `<label class="maker">만들기 담당 <select data-act="maker">${ms.map((p) => `<option value="${p.id}"${g.maker === p.id ? " selected" : ""}>${esc(agent(p.agent).name)}</option>`).join("")}</select></label>` : ""}
            ${g.way === "split" ? `<label class="check"><input type="checkbox" data-act="auto"${g.auto !== false ? " checked" : ""}> 끝나면 검토로 자동 넘기기</label>` : ""}
            <div class="gset-row">
              <button type="button" class="btn small link" data-act="rename">이름 바꾸기</button>
              <button type="button" class="btn small link danger" data-act="ungroup">묶음 풀기</button>
            </div>
          </div>
        </details></span>
      </div>
      ${folders.length > 1 && !g.keepFolders ? `<div class="gnotice" role="note">
        <span>폴더가 서로 달라요. 같은 일을 하려면 한 폴더로 모으는 게 안전해요.</span>
        <button type="button" class="btn small" data-act="merge-folder">${esc(base(makerFolder))} 폴더로 모으기</button>
        <button type="button" class="btn small link" data-act="keep-folder">각자 폴더 그대로</button></div>` : ""}
      <form class="gcompose">
        <input type="text" placeholder="묶음 전체에 부탁하기" aria-label="묶음 전체에 보낼 내용" value="${esc(draft)}">
        <button class="btn" type="submit">모두에게</button>
      </form></div>`;
  }
  function fitCols() {
    const box = $("#panes");
    const fit = Math.max(1, Math.floor(box.clientWidth / 340) || 1);
    box.style.setProperty("--cols", Math.min(fit, 3, Math.max(1, workPanes().length)));   // 칸 수는 창 수와 화면 폭으로 저절로
  }
  window.addEventListener("resize", () => { if (state.view !== "home") fitCols(); });

  /* ---------- 사이드바: 평소엔 아이콘, 올리면 이름 ---------- */
  function renderSide() {
    const active = (v) => state.view === v;
    const inView = (p) => state.view === `pane:${p.id}` || state.view === p.group;
    const link = (p) => `<button type="button" class="app-sidebar-link agent-link${inView(p) ? " active" : ""}${state.selected.has(p.id) ? " selected" : ""}" data-act="open-pane" data-pane="${p.id}" title="${esc(agent(p.agent).name)}, ${esc(base(p.folder))}">
        ${folderMark(p)}${p.status === "waiting" ? '<span class="wait-dot" aria-hidden="true"></span>' : ""}
        <span class="label"><span class="label-name">${esc(base(p.folder))}</span><span class="label-sub">${esc(agent(p.agent).name)}${p.status === "waiting" ? ", 확인 필요" : ""}</span></span></button>`;
    const solo = soloPanes();
    const hasGroups = state.groups.some((g) => members(g).length);
    const pinned = document.body.classList.contains("side-pinned");
    const pinText = innerWidth <= 520 ? "메뉴 닫기" : pinned ? "메뉴 접기" : "메뉴 펼쳐 두기";
    $("#side-panel").innerHTML = `
      <button type="button" class="app-sidebar-link${active("home") ? " active" : ""}" data-act="home" title="홈">${ICON.home}<span class="label"><span class="label-name">홈</span></span></button>
      <button type="button" class="app-sidebar-link side-new" data-act="new" title="새 작업 창">${ICON.plus}<span class="label"><span class="label-name">새 작업 창</span></span></button>
      ${state.panes.length ? `<p class="side-group"><span class="rule" aria-hidden="true"></span><span class="label">${hasGroups && solo.length ? "혼자 작업" : "작업 창"}</span></p>` : ""}
      ${solo.map(link).join("")}
      ${state.groups.map((g) => `
        <button type="button" class="side-group link${active(g.id) ? " on" : ""}" data-act="open-group" data-group="${g.id}" title="${esc(g.name)}"><span class="rule" aria-hidden="true">${ICON.link}</span><span class="label">${esc(g.name)}</span></button>
        ${members(g).map(link).join("")}`).join("")}
      <div class="side-foot">
        <button type="button" class="app-sidebar-link side-pin" data-act="side-pin" aria-pressed="${pinned}" title="${pinText}">${ICON.menu}<span class="label"><span class="label-name">${pinText}</span></span></button>
      </div>`;
  }

  /* ---------- 오른쪽: 에이전트 소식 (권한 요청 먼저) ---------- */
  function lastAgentText(p) {
    for (let i = p.messages.length - 1; i >= 0; i--) {
      const m = p.messages[i];
      if (m.who !== "agent") continue;
      const t = (m.blocks || []).find((b) => b.type === "text" && b.md);
      if (t) return plain(t.md.replace(/```agentdesk-(\w+)[\s\S]*?(```|$)/g, (_, k) => ` (${k === "bars" ? "막대그림" : k === "review" ? "검토 결과" : "흐름도"}) `).replace(/```[\s\S]*?(```|$)/g, " (코드) ")).replace(/\s+/g, " ").trim();
    }
    return "";
  }
  function renderMessages() {
    // 지금 보고 있는 작업 창의 질문은 그 창에 이미 있으니 여기엔 다시 쓰지 않는다
    const shown = new Set(state.view === "home" ? [] : workPanes().map((p) => p.id));
    const allReqs = pendingList();
    const reqs = allReqs.filter(({ p }) => !shown.has(p.id));
    const news = state.panes.filter((p) => lastAgentText(p)).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    const box = (p, inner, cls = "") => `<div class="message-box ${cls}" data-act="open-pane" data-pane="${p.id}" tabindex="0">
        ${avatar(p.agent, "lg")}
        <div class="message-content">
          <div class="message-header">
            <div class="name">${esc(base(p.folder))}</div>
            <span class="message-time">${esc(p.updated || "")}</span>
          </div>${inner}
        </div></div>`;
    $("#messages-list").innerHTML =
      reqs.map(({ p, b }) => box(p, `
          <p class="message-line ask${b.danger ? " danger" : ""}">${esc(b.title)}</p>
          <div class="ask-btns">
            <button type="button" class="btn small ${b.danger ? "danger-outline" : "primary"}" data-act="msg-allow" data-pane="${p.id}" data-perm="${b.id}">${b.danger ? "그래도 허용" : "허용"}</button>
            <button type="button" class="btn small" data-act="msg-deny" data-pane="${p.id}" data-perm="${b.id}">거부</button>
          </div>`, "request")).join("") +
      news.map((p) => box(p, `<p class="message-line">${esc(lastAgentText(p))}</p>`)).join("") ||
      `<p class="messages-empty">아직 소식이 없어요.</p>`;
    const count = $("#bell-count");
    count.hidden = !allReqs.length; count.textContent = allReqs.length;
  }

  function renderSelBar() {
    const n = state.selected.size;
    const bar = $("#sel-bar");
    bar.hidden = n === 0 && !state.modDown;
    bar.classList.toggle("holding", !!state.modDown);
    $("#sel-count").textContent = state.modDown
      ? (n === 0 ? `${MOD}를 누른 채 묶을 창을 클릭하세요` : n === 1 ? `창 1개 고름. 하나 더 클릭하세요` : `창 ${n}개 고름. 손을 떼면 묶여요`)
      : (n < 2 ? `창 ${n}개 고름. 하나 더 고르세요` : `창 ${n}개 고름`);
    $("#sel-group").disabled = n < 2;
  }

  function render() {
    if (state.view !== "home" && !workPanes().length) state.view = "home";
    const home = state.view === "home";
    $("#home-view").hidden = !home;
    $("#work-view").hidden = home;
    document.body.classList.toggle("on-work", !home);
    if (home) renderHome(); else renderWork();
    renderSide(); renderMessages(); renderSelBar();
    document.body.classList.toggle("no-news", API && !state.panes.length);   // 창이 없으면 소식판도 비어 있으니 접는다
    syncGroups();
  }
  /* 묶음 구성은 서버가 갖는다 (3단계: 서버가 역할을 지킴). 화면에서 바꾸면 통째로 보내고, 서버가 알려 주면 따른다 */
  let layoutLoaded = false;
  let serverGroups = "[]";
  const liveGroups = () => state.groups.map((g) => ({ id: g.id, name: g.name, way: g.way, maker: g.maker, auto: g.auto !== false, members: state.panes.filter((p) => p.live && p.group === g.id).map((p) => p.id) })).filter((g) => g.members.length >= 2);
  function syncGroups() {
    if (!API || !layoutLoaded) return;   // 서버 구성을 받기 전에 빈 구성으로 덮어쓰지 않게
    const next = JSON.stringify(liveGroups());
    if (next === serverGroups) return;
    serverGroups = next;
    wsSend({ t: "groups", groups: JSON.parse(next) });
  }
  function applyServerGroups(groups, runs) {
    serverGroups = JSON.stringify(groups.map(({ id, name, way, maker, auto, members }) => ({ id, name, way, maker, auto, members })));
    state.runs = runs || {};
    state.groups = state.groups.filter((g) => !state.panes.some((p) => p.live && p.group === g.id) && !groups.some((x) => x.id === g.id));   // 예시 창 묶음은 그대로
    state.panes.forEach((p) => { if (p.live) p.group = null; });
    for (const g of groups) {
      state.groups.push({ id: g.id, name: g.name, way: g.way, maker: g.maker, auto: g.auto });
      g.members.forEach((id) => { const p = findPane(id); if (p) p.group = g.id; });
      const n = +String(g.id).replace(/\D/g, ""); if (n >= state.nextId) state.nextId = n + 1;
    }
  }
  function applyLayout() {
    const L = S.layout || { groups: [], pg: {} };
    for (const g of L.groups || []) {
      const members = state.panes.filter((p) => p.live && L.pg[p.id] === g.id);
      if (members.length < 2) continue;   // 창이 닫혀 하나만 남은 묶음은 풀어 둔다
      if (!findGroup(g.id)) state.groups.push({ ...g });
      members.forEach((p) => (p.group = g.id));
      const n = +String(g.id).replace(/\D/g, ""); if (n >= state.nextId) state.nextId = n + 1;
    }
  }
  function go(view) { state.view = view; state.maxId = null; closeSide(); render(); $("#main").scrollTop = 0; }

  /* ---------- 가짜 에이전트 동작 ---------- */
  function agentReply(p, blocks, extraTokens) {
    p.status = "working"; render();
    setTimeout(() => {
      const msg = { who: "agent", blocks: [] };
      p.messages.push(msg);
      const [first, ...rest] = blocks;
      const finish = () => {
        msg.blocks.push(...rest);
        const pend = p.messages.some((m) => (m.blocks || []).some((b) => b.type === "permission" && !b.decided));
        p.status = pend ? "waiting" : "done"; p.tokens += extraTokens; p.updated = nowHM(); render();
        notify(p, p.status);
        const el = $(`.pane[data-id="${p.id}"] .msgs`); if (el) el.scrollTop = el.scrollHeight;
      };
      if (first && first.type === "text") {
        const full = first.md; const b = { type: "text", md: "" }; msg.blocks.push(b);
        let i = 0;
        const step = () => {
          i = Math.min(full.length, i + 3); b.md = full.slice(0, i); render();
          const el = $(`.pane[data-id="${p.id}"] .msgs`); if (el) el.scrollTop = el.scrollHeight;
          if (i < full.length) setTimeout(step, S.reduceMotion ? 0 : 28); else finish();
        };
        step();
      } else { if (first) rest.unshift(first); finish(); }
    }, 700);
  }

  /* 끝났거나 내 확인이 필요할 때 알린다. 기본은 그 창을 보고 있지 않을 때만 */
  function notify(p, kind) {
    if (kind === "done" && !S.notifyDone) return;
    if (kind === "waiting" && !S.notifyWait) return;
    const seeing = !document.hidden && state.view !== "home" && workPanes().includes(p) && !(state.maxId && state.maxId !== p.id);
    if (S.notifyWhen === "away" && seeing) return;
    const name = agent(p.agent).name;
    const msg = kind === "done" ? `${name}가 일을 끝냈어요.` : `${name}가 내 확인을 기다려요.`;
    toast(msg, "보기", () => go(p.group || `pane:${p.id}`));
    try { if (document.hidden && "Notification" in window && Notification.permission === "granted") new Notification("아틀리에", { body: msg }); } catch (_) {}
    if (S.notifySound) beep();
  }
  function beep() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; g.gain.setValueAtTime(0.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.25);
      o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.26);
    } catch (_) {}
  }

  function repliesFor(p, text) {
    let blocks = structuredClone(M.replies[p.agent] || M.replies.default);
    if (S.visual === "text" || (S.when === "ask" && !/그림|도표|보여/.test(text))) blocks = blocks.filter((b) => b.type === "text" || b.type === "table");
    return blocks;
  }
  /* 묶음 안의 창에 한 말은 다른 창도 같이 본다 */
  function send(p, text) {
    const g = p.group && findGroup(p.group);
    if (g && !p.live) members(g).filter((q) => q !== p).forEach((q) => q.messages.push({ who: "shared", from: p.agent, text }));
    if (p.live) {   // 묶음이면 서버가 다른 창 소식을 짧게 붙여 보낸다   // 실제 에이전트: 서버에 보내고, 내 말은 서버가 기록해 되돌려 줄 때 그린다
      if (!wsSend({ t: "send", paneId: p.id, text })) toast("서버와 연결이 끊겼어요. 잠시 뒤 다시 보내 주세요.");
      p.status = "working"; render(); return;
    }
    p.messages.push({ who: "me", text });
    agentReply(p, repliesFor(p, text), 380 + Math.round(Math.random() * 400));
  }
  /* 묶음 전체에 부탁: 만들기 담당(같이 방식이면 모두)이 일하고, 나머지는 검토할 준비 */
  function sendGroup(g, text) {
    const makerName = agent((findPane(g.maker) || members(g)[0]).agent).name;
    if (members(g).some((p) => p.live)) {   // 서버가 역할대로 보낸다: 역할 분담이면 만들기 담당 → 끝나면 검토로 자동 넘김
      if (!wsSend({ t: "group-send", groupId: g.id, text })) toast("서버와 연결이 끊겼어요. 잠시 뒤 다시 보내 주세요.");
      return render();
    }
    members(g).forEach((p) => {
      p.messages.push({ who: "me", text, toGroup: true });
      const works = g.way === "together" || g.maker === p.id;
      const blocks = works ? repliesFor(p, text)
        : [{ type: "text", md: `같이 볼게요. **${makerName}**가 만들면 검토해서 의견을 보낼게요.` }];
      agentReply(p, blocks, works ? 420 : 120);
    });
  }
  function decide(p, permId, how) {
    let b; p.messages.forEach((m) => (m.blocks || []).forEach((x) => { if (x.id === permId) b = x; }));
    if (!b) return;
    b.decided = how === "deny" ? "deny" : "allow";
    if (p.live) {   // 실제 에이전트에 답을 보낸다 ("항상 허용"은 M3에서 폴더별로 기억)
      wsSend({ t: "permission", paneId: p.id, id: permId, allow: how !== "deny", always: how === "always" });
      if (how === "always") toast(`${base(p.folder)} 폴더에서 같은 일은 다음부터 묻지 않아요. 설정에서 언제든 지울 수 있어요.`);
      p.status = "working"; render(); return;
    }
    if (how === "always") toast(`${base(p.folder)} 폴더에서는 같은 요청을 다시 묻지 않아요.`);
    const reply = how === "deny"
      ? [{ type: "text", md: "알겠어요. 그 일은 하지 않고 다른 방법을 찾을게요." }]
      : [{ type: "text", md: b.danger ? "14장을 지웠어요. 남은 사진은 **112장**이에요." : "설치했어요. 이어서 디자인을 마무리할게요." }];
    agentReply(p, reply, 240);
  }

  /* ---------- 실제 에이전트와 연결 (WebSocket) ---------- */
  let ws = null, wsTimer = null, wsTries = 0;
  function wsSend(obj) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(obj)); return true; } return false; }
  function connect() {
    if (!API) return;
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => { wsTries = 0; wsSend({ t: "attach" }); };
    ws.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch (_) { return; } onServer(d); };
    ws.onclose = () => { clearTimeout(wsTimer); wsTimer = setTimeout(connect, Math.min(5000, 500 * 2 ** wsTries++)); };
  }
  /* 권한 질문을 쉬운 말로 (위험 분류·자세한 설명은 M3) */
  function permText(tool, input) {
    const file = input.file_path || input.path || "";
    const name = file ? String(file).split("/").pop() : "";
    switch (tool) {
      case "Write": return { title: `${name} 파일을 만들어도 될까요?`, plain: "작업 폴더에 새 파일을 만들거나 덮어써요.", cmd: `${file}\n${String(input.content ?? "").slice(0, 400)}` };
      case "Edit": case "MultiEdit": return { title: `${name} 파일을 고쳐도 될까요?`, plain: "작업 폴더의 파일 내용을 바꿔요.", cmd: String(file) };
      case "Bash": return { title: "명령을 실행해도 될까요?", plain: String(input.description || "컴퓨터에서 명령을 실행해요."), cmd: String(input.command ?? "") };
      case "WebFetch": case "WebSearch": return { title: "인터넷에서 찾아봐도 될까요?", plain: "인터넷 주소를 열어 내용을 읽어요.", cmd: String(input.url ?? input.query ?? "") };
      default: return { title: `${tool} 기능을 써도 될까요?`, plain: "에이전트가 이 기능을 쓰려고 해요.", cmd: JSON.stringify(input).slice(0, 600) };
    }
  }
  /* 서버 이벤트 하나를 그 창의 대화에 반영한다 */
  function applyEvent(p, e) {
    const lastAgent = () => { let m = p.messages[p.messages.length - 1]; if (!m || m.who !== "agent") { m = { who: "agent", blocks: [] }; p.messages.push(m); } return m; };
    switch (e.type) {
      case "session": p.sessionId = e.id; break;
      case "you": p.messages.push({ who: "me", text: e.text, toGroup: !!e.toGroup }); p.updated = nowHM(); p.resting = false; break;
      case "note": lastAgent().blocks.push({ type: "note", text: e.text }); break;
      case "context": lastAgent().blocks.push({ type: "context", text: e.text }); break;
      case "handoff": p.messages.push({ who: "agent", blocks: [{ type: "handoff", dir: e.dir, other: e.other, text: e.text }] }); break;
      case "message-start": p.messages.push({ who: "agent", blocks: [] }); break;
      case "text": { const m = lastAgent(); const b = m.blocks[m.blocks.length - 1]; if (b && b.type === "text") b.md += e.delta; else m.blocks.push({ type: "text", md: e.delta }); break; }
      case "tool": lastAgent().blocks.push({ type: "tool", summary: e.summary }); break;
      case "permission": {
        const t = e.title ? { title: e.title, plain: e.plain, cmd: e.cmd } : permText(e.tool, e.input || {});
        lastAgent().blocks.push({ type: "permission", id: e.id, level: e.level || "caution", danger: e.level === "danger", reasons: e.reasons || [], canAlways: !!e.canAlways, ...t });
        break;
      }
      case "auto-allowed": lastAgent().blocks.push({ type: "auto", summary: `${e.title.replace(/해도 될까요\?|도 될까요\?/, "")} → 자동 허용 (${e.rule}, 이 폴더에서 항상 허용함)` }); break;
      case "permission-done": p.messages.forEach((m) => (m.blocks || []).forEach((b) => { if (b.id === e.id && !b.decided) b.decided = e.expired ? "expired" : e.allow ? "allow" : "deny"; })); break;
      case "usage": p.tokens += (e.input || 0) + (e.output || 0) + (e.cacheWrite || 0); break;
      case "status":
        p.status = e.status;
        if (e.status === "error" && e.message) lastAgent().blocks.push({ type: "error", message: e.message });
        if (e.status === "done" || e.status === "waiting") p.updated = nowHM();
        break;
    }
  }
  /* 글이 흘러올 때마다 다시 그리면 무거우니 한 화면 틀(frame)에 한 번만 */
  let renderQueued = false;
  function renderSoon() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }
  function onServer(d) {
    if (d.t === "snapshot") {
      // 새로 고침했거나 다시 연결됨: 서버에 살아 있는 세션을 창으로 되살린다
      for (const s of d.sessions) {
        let p = findPane(s.paneId);
        if (!p) { p = { id: s.paneId, live: true, agent: s.agent, folder: s.folder, group: null, status: "idle", tokens: 0, messages: [], updated: nowHM() }; state.panes.push(p); }
        p.messages = []; p.tokens = 0;
        s.log.forEach((e) => applyEvent(p, e));
        p.resting = !s.running;
        if (!s.running && p.status !== "error") p.status = "done";
      }
      return render();
    }
    if (d.t === "groups") {
      const first = !layoutLoaded;
      applyServerGroups(d.groups, d.runs);
      // 예전 버전에서 브라우저 설정에 저장해 둔 묶음은 처음 한 번 서버로 옮긴다
      if (first && !d.groups.length && S.layout && (S.layout.groups || []).length) {
        settingsReady.then(() => { applyLayout(); S.layout = { groups: [], pg: {} }; save(); layoutLoaded = true; render(); });
        return render();
      }
      layoutLoaded = true;
      return renderSoon();
    }
    if (d.t === "error") {
      const p = d.paneId && findPane(d.paneId);
      if (p) { p.status = "error"; p.messages.push({ who: "agent", blocks: [{ type: "error", message: d.message }] }); render(); }
      else toast(d.message);
      return;
    }
    if (d.t === "opened") { const p = findPane(d.paneId); if (p) { p.folder = d.folder; render(); } return; }
    if (d.t === "event") {
      const p = findPane(d.paneId); if (!p) return;
      const before = p.status;
      applyEvent(p, d.e);
      if (d.e.type === "status" && before !== p.status && (p.status === "done" || p.status === "waiting")) notify(p, p.status);
      renderSoon();
    }
  }

  /* ---------- 고르기와 묶기 ---------- */
  function toggleSelect(id) { state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id); render(); }
  function clearSelect() { if (state.selected.size) { state.selected.clear(); render(); } }
  /* 고른 창을 바로 묶는다. 이름·방식·폴더는 묶음 막대에서 나중에 바꾼다 */
  function linkSelected() {
    const ps = [...state.selected].map(findPane).filter(Boolean);
    state.selected.clear();
    if (ps.length < 2) { render(); if (ps.length) toast("창을 두 개 이상 클릭해야 묶여요."); return; }
    const gids = [...new Set(ps.map((p) => p.group).filter(Boolean))];
    let g, created = false;
    if (gids.length) {
      g = findGroup(gids[0]);
      gids.slice(1).forEach((id) => { state.panes.forEach((q) => { if (q.group === id) q.group = g.id; }); state.groups = state.groups.filter((x) => x.id !== id); });
    } else {
      g = { id: "g" + state.nextId++, name: base(ps[0].folder).replace(/-/g, " "), way: "split", maker: ps[0].id };
      state.groups.push(g); created = true;
    }
    ps.forEach((p) => (p.group = g.id));
    go(g.id);
    const names = ps.map((p) => agent(p.agent).name).join(", ");
    if (created) toast(`${names}를 묶었어요. 이제 서로 대화를 같이 봐요.`, "되돌리기", () => ungroup(g.id, true));
    else toast(`${g.name} 묶음에 넣었어요.`);
  }
  function leave(p) {
    const g = findGroup(p.group); if (!g) return;
    p.group = null;
    const rest = members(g);
    if (rest.length < 2) { rest.forEach((q) => (q.group = null)); state.groups = state.groups.filter((x) => x !== g); }
    else if (g.maker === p.id) g.maker = rest[0].id;
    if (state.view === g.id && !findGroup(g.id)) state.view = "home";
    render();
    toast(`${agent(p.agent).name}를 ${g.name} 묶음에서 뺐어요.`);
  }
  function ungroup(gid, quiet) {
    const g = findGroup(gid); if (!g) return;
    const ms = members(g);
    ms.forEach((p) => (p.group = null));
    state.groups = state.groups.filter((x) => x !== g);
    go("home");
    if (quiet) return;
    toast(`${g.name} 묶음을 풀었어요. 창 ${ms.length}개는 혼자 작업으로 돌아갔어요.`, "되돌리기", () => {
      ms.forEach((p) => (p.group = g.id)); state.groups.push(g); go(g.id);
    });
  }
  function closePane(p) {
    const idx = state.panes.indexOf(p); state.panes.splice(idx, 1); state.selected.delete(p.id);
    const g = p.group && findGroup(p.group);
    const rest = g ? members(g) : [];
    if (g && rest.length < 2) { rest.forEach((q) => (q.group = null)); state.groups = state.groups.filter((x) => x !== g); }
    render();
    if (p.live) {   // 실제 에이전트는 프로세스가 끝나서 되돌릴 수 없다
      wsSend({ t: "close", paneId: p.id });
      toast(`${agent(p.agent).name} 작업 창을 닫았어요. 폴더 안 파일은 그대로 있어요.`);
      return;
    }
    toast(`${agent(p.agent).name} 작업 창을 닫았어요.`, "되돌리기", () => {
      state.panes.splice(idx, 0, p);
      if (g && !findGroup(g.id)) { state.groups.push(g); rest.forEach((q) => (q.group = g.id)); }
      render();
    });
  }
  const openOf = (p) => (p.group ? p.group : `pane:${p.id}`);

  /* ---------- 이벤트 ---------- */
  /* ⌘(윈도우 Ctrl)를 누른 채 카드·창·목록을 클릭하면 고르고, 손을 떼면 묶인다 */
  const isModKey = (e) => e.key === (isMac ? "Meta" : "Control");
  document.addEventListener("click", (e) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const target = e.target.closest(".project-box, .pane, .agent-link");
    if (!mod || !target || $("dialog[open]")) return;
    e.preventDefault(); e.stopPropagation();
    state.modPicked = true;
    toggleSelect(target.dataset.id || target.dataset.pane);
  }, true);
  document.addEventListener("keyup", (e) => {
    if (!isModKey(e)) return;
    state.modDown = false; document.body.classList.remove("linking");
    if (state.modPicked) { state.modPicked = false; linkSelected(); } else renderSelBar();
  });
  window.addEventListener("blur", () => { state.modDown = false; document.body.classList.remove("linking"); renderSelBar(); });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".gset")) $$(".gset[open]").forEach((d) => (d.open = false));   // 묶음 설정은 바깥을 누르면 닫힌다
    const t = e.target.closest("[data-act]");
    const boxEl = e.target.closest(".project-box");
    if (!t) { if (boxEl) go(openOf(findPane(boxEl.dataset.id))); return; }
    const host = t.closest(".pane, .project-box");
    const p = host && findPane(host.dataset.id);
    switch (t.dataset.act) {
      case "home": go("home"); break;
      case "open": case "open-pane": { const q = p || findPane(t.dataset.pane); if (!q) return; go(openOf(q));
        const el = $(`.pane[data-id="${q.id}"]`); if (el) el.scrollIntoView({ block: "nearest", inline: "nearest" }); break; }
      case "open-group": go(t.dataset.group); break;
      case "select": toggleSelect(p.id); break;
      case "leave": leave(p); break;
      case "close": closePane(p); break;
      case "max": state.maxId = state.maxId === p.id ? null : p.id; render(); break;
      case "allow": case "deny": case "always": decide(p, t.dataset.perm, t.dataset.act); break;
      case "msg-allow": case "msg-deny": e.stopPropagation(); decide(findPane(t.dataset.pane), t.dataset.perm, t.dataset.act.slice(4)); break;
      case "clear-search": $("#search").value = ""; state.query = ""; render(); break;
      case "preview": openPreview(t.dataset.file); break;
      case "new": openNew(); break;
      case "settings": openSettings(false); break;
      case "side-pin": toggleSidePin(); break;
      case "way": { const g = findGroup(state.view); g.way = t.dataset.way; render(); toast(`${g.name}: ${WAY[g.way]} 방식으로 바꿨어요.`); break; }
      case "ungroup": ungroup(state.view); break;
      case "group-review": wsSend({ t: "group-review", groupId: state.view }); toast("검토 담당에게 넘겼어요."); break;
      case "group-continue": wsSend({ t: "group-continue", groupId: state.view }); toast("주고받기를 이어서 해요. 상한은 다시 2번부터 세요."); break;
      case "rename": { const h = $("#work-title"); h.contentEditable = "plaintext-only"; h.focus(); getSelection().selectAllChildren(h); break; }
      case "merge-folder": { const g = findGroup(state.view); const ms = members(g); const to = (findPane(g.maker) || ms[0]).folder;
        ms.forEach((q) => { if (q.folder === to) return; if (q.live) wsSend({ t: "move", paneId: q.id, folder: to }); else q.folder = to; });
        render(); toast(`모두 ${base(to)} 폴더에서 일해요. 옮긴 창은 새 대화로 이어 가요.`); break; }
      case "keep-folder": findGroup(state.view).keepFolders = true; render(); toast("각자 폴더에서 일하고, 결과만 서로 주고받아요."); break;
      case "manage-agents": $("#dlg-new").close("cancel"); openSettings(true); break;
    }
  });
  document.addEventListener("keydown", (e) => {
    // 카드·소식은 Enter로 연다
    if (e.key === "Enter" && e.target.matches?.(".project-box, .message-box")) { e.preventDefault(); const p = findPane(e.target.dataset.id || e.target.dataset.pane); if (p) go(openOf(p)); }
  });
  document.addEventListener("change", (e) => {
    if (e.target.matches('[data-act="auto"]')) { const g = findGroup(state.view); g.auto = e.target.checked; render(); toast(g.auto ? "만들기 담당이 끝나면 검토로 자동으로 넘겨요." : "자동으로 넘기지 않아요. '검토 맡기기'로 직접 넘겨요."); return; }
    if (e.target.matches('[data-act="maker"]')) { const g = findGroup(state.view); g.maker = e.target.value; render(); toast(`이제 ${agent(findPane(g.maker).agent).name}만 파일을 고쳐요.`); }
  });
  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f.matches(".gcompose")) { e.preventDefault(); const inp = $("input", f); const text = inp.value.trim(); if (!text) return; inp.value = ""; sendGroup(findGroup(state.view), text); return; }
    if (!f.matches(".composer")) return;
    e.preventDefault();
    const ta = $("textarea", f); const text = ta.value.trim(); if (!text) return;
    ta.value = ""; send(findPane(f.closest(".pane").dataset.id), text);
  });

  /* 묶음 이름 고치기: 제목에서 바로 */
  const title = $("#work-title");
  title.addEventListener("blur", () => {
    if (title.contentEditable !== "plaintext-only") return;
    title.contentEditable = "false";
    const g = findGroup(state.view); const v = title.textContent.trim();
    if (g && v && v !== g.name) { g.name = v; toast(`묶음 이름을 "${v}"(으)로 바꿨어요.`); }
    render();
  });
  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); title.blur(); }
    if (e.key === "Escape") { title.textContent = findGroup(state.view)?.name || title.textContent; title.blur(); }
  });

  /* 찾기: 홈의 카드를 거른다 */
  $("#search").addEventListener("input", (e) => { state.query = e.target.value; if (state.view !== "home") state.view = "home"; render(); });

  document.addEventListener("keydown", (e) => {
    if (e.target.matches?.(".composer textarea") && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); return; }
    if ($("dialog[open]")) return;
    if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#search").focus(); return; }
    if (isModKey(e) && !e.repeat) { state.modDown = true; document.body.classList.add("linking"); renderSelBar(); }
    else if (e.key === "Escape") { state.modPicked = false; $$(".gset[open]").forEach((d) => (d.open = false)); clearSelect(); closeMessages(); }
  });
  $("#sel-group").addEventListener("click", linkSelected);
  $("#sel-clear").addEventListener("click", clearSelect);

  /* 머리줄 버튼 */
  $("#bell").addEventListener("click", () => { openMessages(); $("#messages-list .request")?.focus(); });
  function openMessages() { $("#messages").classList.add("show"); }
  function closeMessages() { $("#messages").classList.remove("show"); }
  $("#messages-btn").addEventListener("click", openMessages);
  $("#messages-close").addEventListener("click", closeMessages);

  /* 미리보기 */
  function openPreview(file) {
    $("#preview").hidden = false; $("#toggle-preview").setAttribute("aria-pressed", "true");
    $("#preview-title").textContent = file || "index.html";
    $("#preview-frame").srcdoc = M.reportHtml;
    document.body.classList.add("previewing"); fitCols();
  }
  function closePreview() { $("#preview").hidden = true; $("#toggle-preview").setAttribute("aria-pressed", "false"); document.body.classList.remove("previewing"); fitCols(); }
  $("#toggle-preview").hidden = API;   // 실제 결과 미리보기는 다음 단계. 지금은 예시 화면에서만
  $("#toggle-preview").addEventListener("click", () => ($("#preview").hidden ? openPreview() : closePreview()));
  $("#preview-close").addEventListener("click", closePreview);

  /* 로고: 넓은 화면에서는 홈으로, 좁은 화면(왼쪽 목록이 숨은 곳)에서는 목록을 연다 */
  function closeSide() { document.body.classList.remove("side-open"); }
  const wide = () => innerWidth > 520;
  $("#brand").addEventListener("click", () => (wide() ? go("home") : document.body.classList.toggle("side-open")));
  /* 왼쪽 아래 메뉴 버튼: 넓은 화면에서는 펼친 채 고정/접기 (기억), 좁은 화면에서는 목록 닫기 */
  try { if (localStorage.getItem("atelier.sidePinned") === "1") document.body.classList.add("side-pinned"); } catch (_) {}
  function toggleSidePin() {
    if (!wide()) return closeSide();
    const on = document.body.classList.toggle("side-pinned");
    try { localStorage.setItem("atelier.sidePinned", on ? "1" : "0"); } catch (_) {}
    renderSide(); fitCols();
  }
  document.addEventListener("click", (e) => { if (document.body.classList.contains("side-open") && !e.target.closest(".app-sidebar") && !e.target.closest("#brand")) closeSide(); });

  /* 새 작업 창 */
  const dNew = $("#dlg-new");
  function fillAgentPicker() {
    const list = agents().filter(canTalk);
    $("#pick-agent").innerHTML = list.map((a, i) =>
      `<label class="pick"><input type="radio" name="agent" value="${a.id}"${i === 0 ? " checked" : ""}>
        ${avatar(a.id)}<span class="pick-name">${esc(a.name)}</span><span class="pick-desc">${PERM_MODES.find((m) => m.id === perm(a.id)).name}</span></label>`).join("")
      || '<p class="hint">대화할 수 있는 에이전트가 없어요. Claude Code를 설치한 뒤 설정에서 다시 찾아 주세요.</p>';
    $("#pick-more").innerHTML = othersLine() + ` <button type="button" class="btn small link" data-act="manage-agents">관리</button>`;
  }
  /* 고를 수 없는 에이전트를 한 줄로 */
  function othersLine() {
    const keyOnly = agents().filter((a) => a.installed !== false && a.apiOnly && auth(a.id) !== "api").map((a) => a.name);
    const later = agents().filter((a) => a.installed !== false && !canTalk(a) && !keyOnly.includes(a.name)).map((a) => a.name);
    const missing = agents().filter((a) => a.installed === false).map((a) => a.name);
    return [keyOnly.length ? `${esc(keyOnly.join("·"))}는 API 키를 넣어야 써요(설정 → 에이전트).` : "", later.length ? `${esc(later.join("·"))}는 아직 대화로 연결하지 못해요(터미널 화면 연결은 나중에).` : "", missing.length ? `설치 안 됨: ${esc(missing.join(", "))}` : ""].filter(Boolean).join(" ");
  }
  /* 기존 폴더 고르기: 서버에서 실제 폴더를 받아 한 단계씩 들어간다 (홈 폴더 안만) */
  const dirOf = (p) => p.replace(/\/[^/]+$/, "") || "~";
  function renderFolderTree(path, parent, dirs, pick) {
    $("#ft-path").textContent = path;
    $("#ft-up").disabled = !parent;
    $("#ft-up").dataset.to = parent || "";
    const row = (val, label, open) => `<li class="ft-row"><label class="radio"><input type="radio" name="existing" value="${esc(val)}"${val === pick ? " checked" : ""}>${ICON.folder}<span>${esc(label)}</span></label>${open ? `<button type="button" class="btn small link" data-ft-open="${esc(val)}" aria-label="${esc(label)} 안으로">안으로</button>` : ""}</li>`;
    $("#folder-tree").innerHTML = row(path, `이 폴더 (${path})`, false) + (dirs.length ? dirs.map((d) => row(d.path, d.name, true)).join("") : '<li class="none">안에 폴더가 없어요.</li>');
  }
  async function loadFolders(path, pick) {
    showNewError("");
    if (!API) {   // 서버 없이 열었을 때: 가짜 목록
      renderFolderTree("~/에이전트작업", "~", M.existingFolders.map((f) => ({ name: base(f), path: f })), pick || M.existingFolders[0]);
      return;
    }
    try {
      const l = await api("GET", "/api/folders" + (path ? "?path=" + encodeURIComponent(path) : ""));
      M.home = l.workRoot; updatePath();
      renderFolderTree(l.path, l.parent, l.dirs, pick || l.path);
    } catch (e) { showNewError(e.message); }
  }
  $("#ft-up").addEventListener("click", (e) => { const to = e.currentTarget.dataset.to; if (to) loadFolders(to); });
  $("#folder-tree").addEventListener("click", (e) => { const b = e.target.closest("[data-ft-open]"); if (b) loadFolders(b.dataset.ftOpen); });
  function showNewError(msg) { const el = $("#new-error"); el.textContent = msg; el.hidden = !msg; }

  const slug = (s) => s.trim().replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, "-");
  const updatePath = () => ($("#new-folder-path").textContent = `${M.home}/${slug($("#new-folder-name").value) || "…"}`);
  $("#new-folder-name").addEventListener("input", () => { updatePath(); showNewError(""); });
  dNew.addEventListener("change", (e) => {
    if (e.target.name === "folder") {
      $$("[data-for]", dNew).forEach((s) => (s.hidden = s.dataset.for !== e.target.value));
      $("#new-folder-name").disabled = e.target.value !== "new";
      showNewError("");
    }
    if (e.target.name === "with") $$("[data-for-with]", dNew).forEach((s) => (s.hidden = s.dataset.forWith !== e.target.value));
  });
  /* from: 카드의 + 버튼에서 열면 그 창의 폴더·묶음을 미리 골라 둔다 */
  function openNew(from) {
    fillAgentPicker();
    showNewError("");
    const opts = state.groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
    $("#join-group").innerHTML = opts || "<option disabled>아직 묶음이 없어요</option>";
    $('input[name="with"][value="group"]').disabled = !state.groups.length;
    $("#with-set").hidden = !state.groups.length;   // 묶음이 없으면 고를 것도 없다
    const g = from ? (from.group && findGroup(from.group)) : findGroup(state.view);
    $(`input[name="with"][value="${g ? "group" : "solo"}"]`).click();
    if (g) $("#join-group").value = g.id;
    if (from) { $('input[name="folder"][value="existing"]').click(); loadFolders(dirOf(from.folder), from.folder); }
    else loadFolders();
    updatePath(); closeSide(); dNew.showModal();
  }
  $("#open-new").addEventListener("click", () => openNew());
  /* 작업 창 열기: 새 폴더는 서버가 실제로 만든 뒤에 창을 연다. 실패하면 대화상자에 남아 이유를 보여준다 */
  $("#new-form").addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "ok") return;           // 취소는 그냥 닫힌다
    e.preventDefault();
    const fd = new FormData($("#new-form"));
    const kind = fd.get("folder");
    const agentId = fd.get("agent");
    if (!agentId) return showNewError("에이전트를 하나 골라 주세요.");
    let folder;
    if (kind === "new") {
      const name = $("#new-folder-name").value;
      if (API) {
        $("#new-ok").disabled = true;
        try { folder = (await api("POST", "/api/folders", { name })).path; }
        catch (err) { return showNewError(err.message); }
        finally { $("#new-ok").disabled = false; }
      } else folder = `${M.home}/${slug(name)}`;
    } else {
      folder = fd.get("existing");
      if (!folder) return showNewError("폴더를 하나 골라 주세요.");
    }
    const group = fd.get("with") === "group" ? $("#join-group").value : null;
    // 실제 창 id는 새로 고침 뒤에도 겹치지 않게 시간+무작위로
    const id = API ? "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : "p" + state.nextId++;
    const p = { id, live: API, updated: nowHM(), agent: agentId, folder, group, status: "idle", tokens: 0,
      messages: API ? [] : [{ who: "agent", blocks: [{ type: "text", md: `**${base(folder)}** 폴더에서 일할 준비가 됐어요. 무엇을 할까요?` }] }] };
    state.panes.push(p);
    if (API && !wsSend({ t: "open", paneId: id, agent: agentId, folder, perm: perm(agentId), auth: auth(agentId), rules: S.rules, visual: S.visual, model: S.model || undefined })) {
      p.status = "error"; p.messages.push({ who: "agent", blocks: [{ type: "error", message: "서버와 연결이 끊겨서 창을 열지 못했어요. 잠시 뒤 다시 해 주세요." }] });
    }
    dNew.close("ok");
    go(openOf(p));
    toast(kind === "new" ? `${folder} 폴더를 만들었어요.` : `${agent(agentId).name} 작업 창을 열었어요.`);
    $(`.pane[data-id="${p.id}"] textarea`)?.focus();
  });

  /* 설정 */
  const dSet = $("#dlg-settings");
  const TOKEN_HINT = {
    text: "도표 없이 글로만 설명해요. 토큰이 가장 적어요.",
    diagram: "에이전트는 짧은 설명만 쓰고 그림은 이 화면이 그려요. 토큰이 거의 늘지 않아요.",
    motion: "움직임도 이 화면이 만들어서 토큰은 '도표도 함께'와 같아요."
  };
  /* 에이전트: 대화할 수 있는 것만 줄로. 바꾸기는 누르면 펼쳐진다 */
  function renderAgentList() {
    const opened = new Set($$("#agent-list details[open]").map((d) => d.dataset.agent));
    const keyable = (a) => a.apiOnly && a.installed !== false && (!API || a.talk);   // API 키를 넣으면 쓸 수 있는 것 (Gemini CLI)
    const list = agents().filter((a) => canTalk(a) || keyable(a) || a.custom);
    $("#agent-list").innerHTML = list.map((a) => {
      const pm = PERM_MODES.find((m) => m.id === perm(a.id));
      const ok = canTalk(a) || keyable(a);
      return `<li><details data-agent="${a.id}"${opened.has(a.id) ? " open" : ""}>
        <summary>${avatar(a.id)}<span class="al-name">${esc(a.name)}</span>
          <span class="al-sum">${ok ? `${auth(a.id) === "api" ? "API 키" : "구독"}, ${pm.name}` : a.installed === false ? "설치 안 됨" : "아직 연결 안 됨"}</span></summary>
        <div class="al-auth">
        ${ok ? `<label>로그인
          <select data-agent-auth="${a.id}">
            <option value="sub"${auth(a.id) === "sub" ? " selected" : ""}>구독 그대로</option>
            <option value="api"${auth(a.id) === "api" ? " selected" : ""}>API 키</option>
          </select>
        </label>
        ${auth(a.id) === "api" ? `<div class="key-row">
          <input type="password" data-key-input="${a.id}" placeholder="API 키 붙여 넣기" aria-label="${esc(a.name)} API 키" autocomplete="off" spellcheck="false">
          <button type="button" class="btn small" data-key-save="${a.id}">저장</button>
          <button type="button" class="btn small link" data-key-del="${a.id}">지우기</button>
          <p class="key-state" data-key-state="${a.id}">확인 중…</p>
        </div>` : ""}
        <label>물어보는 방식
          <select data-agent-perm="${a.id}">
            ${PERM_MODES.map((m) => `<option value="${m.id}"${pm.id === m.id ? " selected" : ""}>${m.name}</option>`).join("")}
          </select>
        </label>
        <p class="al-note${pm.id === "machine" || pm.id === "auto" ? " caution" : ""}">${pm.note}</p>
        ${a.note ? `<p class="al-note caution">${esc(a.note)}</p>` : ""}` : ""}
        <div class="al-row">
          <label class="color-row">색 <input type="color" value="${color(a.id)}" data-agent-color="${a.id}" aria-label="${esc(a.name)} 색"></label>
          <span class="hint">${esc(a.link || "")}${a.version ? ", v" + esc(a.version) : ""}</span>
          ${a.custom ? `<button type="button" class="btn small link danger" data-remove-agent="${a.id}">목록에서 빼기</button>` : ""}
        </div>
        </div></details></li>`;
    }).join("");
    $("#agent-others").innerHTML = othersLine();
    refreshKeyStates();
  }
  /* API 키: 값은 화면에 다시 보여주지 않고, 키체인에 있는지만 표시한다 */
  async function refreshKeyStates() {
    const ids = $$("[data-key-state]").map((el) => el.dataset.keyState);
    if (!ids.length) return;
    if (!API) { ids.forEach((id) => ($(`[data-key-state="${id}"]`).textContent = "서버로 켰을 때 저장할 수 있어요.")); return; }
    try {
      const { have } = await api("GET", "/api/secrets?names=" + ids.map((id) => `apikey:${id}`).join(","));
      ids.forEach((id) => {
        const el = $(`[data-key-state="${id}"]`); if (!el) return;
        const on = !!have[`apikey:${id}`];
        el.textContent = on ? "키체인에 저장돼 있어요." : "아직 저장된 키가 없어요.";
        el.classList.toggle("ok", on);
      });
    } catch (e) { ids.forEach((id) => ($(`[data-key-state="${id}"]`).textContent = e.message)); }
  }
  function syncSettingsForm() {
    $$("[data-set]", dSet).forEach((el) => { if (el === document.activeElement) return; const k = el.dataset.set; if (el.type === "checkbox") el.checked = !!S[k]; else el.value = S[k] ?? ""; });
    $('[data-out="size"]').textContent = S.size + "px";
    $('[data-out="leading"]').textContent = Number(S.leading).toFixed(1);
    $("#token-hint").textContent = TOKEN_HINT[S.visual];
    renderAgentList(); renderNotifyPerm(); renderChannels();
  }
  /* 메신저 알림: 서버가 연결 상태만 알려 준다 (토큰·주소는 화면에 다시 오지 않음) */
  const MSG = [
    { id: "telegram", name: "텔레그램", ph: "봇 토큰 (숫자:글자)", guide: ["텔레그램에서 @BotFather에게 /newbot 을 보내 봇을 만들어요.", "받은 토큰을 아래에 붙여 넣어요.", "내 봇에게 아무 말이나 한 번 보낸 뒤 '연결하기'를 눌러요."] },
    { id: "discord", name: "디스코드", ph: "https://discord.com/api/webhooks/…", guide: ["알림 받을 채널의 설정 → 연동 → 웹후크 → 새 웹후크를 만들어요.", "'웹후크 URL 복사'를 눌러 아래에 붙여 넣어요."] },
    { id: "slack", name: "슬랙", ph: "https://hooks.slack.com/services/…", guide: ["api.slack.com/apps 에서 앱을 만들고 Incoming Webhooks를 켜요.", "알림 받을 채널을 고르고 받은 주소를 아래에 붙여 넣어요."] },
    { id: "kakao", name: "카카오톡", ph: "REST API 키 (32자리)", note: "카톡 '나와의 채팅'에 쌓여서 폰 알림이 안 울릴 수 있어요.",
      guide: ["developers.kakao.com 에서 내 애플리케이션을 만들어요.", () => `카카오 로그인을 켜고 리다이렉트 주소에 ${location.origin}/oauth/kakao 를 등록, 동의항목 '카카오톡 메시지 전송'을 켜요.`, "REST API 키와, 그 키 수정 화면의 '클라이언트 시크릿 → 카카오 로그인' 코드를 붙여 넣고 '카카오 로그인'을 눌러요."] },
  ];
  let kakaoKey = false;   // REST API 키를 저장했는지 (로그인 버튼을 보일지)
  let msgState = null;
  async function renderChannels() {
    const ul = $("#channel-list");
    if (API && !msgState) {
      try { msgState = (await api("GET", "/api/notify")).channels; } catch (_) { msgState = {}; }
      try { kakaoKey = !!(await api("GET", "/api/secrets?names=msg:kakao-key")).have["msg:kakao-key"]; } catch (_) {}
    }
    const opened = new Set($$("#channel-list details[open]").map((d) => d.dataset.ch));
    ul.innerHTML = MSG.map((c) => {
      const on = !!(msgState && msgState[c.id]);
      return `<li><details data-ch="${c.id}"${opened.has(c.id) ? " open" : ""}>
        <summary><strong>${c.name}</strong><span class="ch-state${on ? " on" : ""}">${on ? "연결됨" : "연결 안 됨"}</span></summary>
        <div class="ch-body">
          ${!API ? '<p class="hint">서버로 켰을 때 연결할 수 있어요.</p>' : on ? `<div class="share-row">
            <button type="button" class="btn small" data-ch-test="${c.id}">시험으로 보내기</button>
            <button type="button" class="btn small link danger" data-ch-off="${c.id}">연결 끊기</button></div>` : `
            <ol class="ch-guide">${c.guide.map((g) => `<li>${esc(typeof g === "function" ? g() : g)}</li>`).join("")}</ol>
            ${c.note ? `<p class="hint">${esc(c.note)}</p>` : ""}
            <div class="key-row"><input type="password" data-ch-input="${c.id}" placeholder="${esc(c.ph)}" aria-label="${c.name} ${c.id === "telegram" ? "봇 토큰" : c.id === "kakao" ? "REST API 키" : "웹후크 주소"}" autocomplete="off" spellcheck="false">
            ${c.id === "kakao" ? "" : `<button type="button" class="btn small" data-ch-save="${c.id}">연결하기</button>`}</div>
            ${c.id === "kakao" ? `<div class="key-row"><input type="password" data-ch-secret="kakao" placeholder="클라이언트 시크릿 (꺼 두었으면 비워요)" aria-label="카카오 클라이언트 시크릿" autocomplete="off" spellcheck="false">
            <button type="button" class="btn small" data-ch-save="kakao">키 저장</button></div>` : ""}
            ${c.id === "kakao" && kakaoKey ? '<button type="button" class="btn small primary" data-ch-login="kakao">카카오 로그인</button><p class="hint">로그인 창에서 동의한 뒤 이 화면으로 돌아오면 연결돼요.</p>' : ""}`}
        </div></details></li>`;
    }).join("");
  }
  $("#channel-list").addEventListener("click", async (e) => {
    const login = e.target.closest("[data-ch-login]");
    if (login) {
      try { const { url } = await api("GET", "/api/notify/kakao/login"); window.open(url, "_blank", "noopener"); toast("카카오 로그인 창을 열었어요. 동의한 뒤 돌아오세요."); }
      catch (err) { toast(err.message); }
      return;
    }
    const btn = e.target.closest("[data-ch-save], [data-ch-test], [data-ch-off]");
    if (!btn) return;
    const id = btn.dataset.chSave || btn.dataset.chTest || btn.dataset.chOff;
    const name = MSG.find((c) => c.id === id).name;
    btn.disabled = true;
    try {
      if (btn.dataset.chSave) {
        const input = $(`[data-ch-input="${id}"]`);
        if (!input.value.trim()) { toast("값을 붙여 넣어 주세요."); return; }
        const sec = $(`[data-ch-secret="${id}"]`);
        const value = input.value.trim(), secret = sec ? sec.value.trim() : ""; input.value = ""; if (sec) sec.value = "";   // 화면에 남기지 않는다
        msgState = (await api("PUT", `/api/notify/${id}`, secret ? { value, secret } : { value })).channels;
        if (id === "kakao") { kakaoKey = true; toast("키를 키체인에 저장했어요. 이제 '카카오 로그인'을 눌러 주세요."); }
        else toast(`${josa(name, "을", "를")} 연결했어요. '시험으로 보내기'로 확인해 보세요.`);
      } else if (btn.dataset.chTest) { await api("POST", `/api/notify/${id}/test`); toast(`${name}로 시험 알림을 보냈어요.`); }
      else { msgState = (await api("DELETE", `/api/notify/${id}`)).channels; if (id === "kakao") kakaoKey = false; toast(`${name} 연결을 끊었어요.`); }
    } catch (err) { toast(err.message); msgState = null; }
    finally { btn.disabled = false; renderChannels(); }
  });
  // 카카오 로그인 창에서 돌아오면 연결 상태를 다시 읽는다
  window.addEventListener("focus", () => { if (dSet.open) { msgState = null; renderChannels(); } });
  function renderNotifyPerm() {
    const np = "Notification" in window ? Notification.permission : "unsupported";
    $("#notify-perm").textContent = { granted: "다른 프로그램을 쓸 때도 알려 드려요.", denied: "브라우저에서 막혀 있어요. 주소창 왼쪽 자물쇠에서 알림을 허용해 주세요.", default: "", unsupported: "이 브라우저는 화면 밖 알림을 지원하지 않아요." }[np];
    $("#ask-notify").hidden = np !== "default";
  }
  dSet.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset.agentColor) { S.agentColors[el.dataset.agentColor] = el.value; save(); render(); return; }
    if (el.dataset.agentAuth) { S.agentAuth[el.dataset.agentAuth] = el.value; save(); renderAgentList(); return; }
    if (el.dataset.agentPerm) { S.agentPerm[el.dataset.agentPerm] = el.value; save(); renderAgentList(); render(); return; }
    const k = el.dataset.set; if (!k) return;
    S[k] = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
    applySettings(); save(); syncSettingsForm();
    if (["visual", "reduceMotion"].includes(k)) render();
  });
  $("#ask-notify").addEventListener("click", async () => { try { await Notification.requestPermission(); } catch (_) {} renderNotifyPerm(); });
  dSet.addEventListener("click", async (e) => {
    const ks = e.target.closest("[data-key-save]"), kd = e.target.closest("[data-key-del]");
    if (ks || kd) {
      if (!API) return toast("서버로 켰을 때 저장할 수 있어요. ./run.sh 로 켜 주세요.");
      const id = (ks || kd).dataset.keySave || (ks || kd).dataset.keyDel;
      try {
        if (ks) {
          const input = $(`[data-key-input="${id}"]`);
          if (!input.value.trim()) return toast("API 키를 붙여 넣어 주세요.");
          await api("PUT", `/api/secrets/apikey:${id}`, { value: input.value.trim() });
          input.value = "";   // 화면에 남기지 않는다
          toast("키체인에 저장했어요. 새로 여는 작업 창부터 이 키를 써요.");
        } else { await api("DELETE", `/api/secrets/apikey:${id}`); toast("키를 지웠어요."); }
      } catch (err) { toast(err.message); }
      return refreshKeyStates();
    }
    const rm = e.target.closest("[data-remove-agent]"); if (!rm) return;
    const id = rm.dataset.removeAgent;
    if (state.panes.some((p) => p.agent === id)) return toast("이 에이전트의 작업 창을 먼저 닫아 주세요.");
    if (API) {
      api("DELETE", `/api/agents/${encodeURIComponent(id)}`).then((r) => { serverAgents = r.agents; renderAgentList(); toast("목록에서 뺐어요."); }).catch((err) => toast(err.message));
    } else { S.customAgents = S.customAgents.filter((a) => a.id !== id); save(); renderAgentList(); }
  });
  /* 직접 추가: 서버가 명령 이름을 검사하고, 이 컴퓨터에 있는지 바로 찾아본다 */
  $("#aa-add").addEventListener("click", async () => {
    const name = $("#aa-name").value.trim(), cmd = $("#aa-cmd").value.trim();
    if (!name || !cmd) return toast("이름과 실행 명령을 모두 적어 주세요.");
    const color = hslHex(Math.floor(Math.random() * 360), 45, 42);
    const link = $("#aa-link").value;
    if (API) {
      try {
        const r = await api("POST", "/api/agents", { name, cmd, link, color });
        serverAgents = r.agents;
        toast(r.agent.installed ? `${josa(name, "을", "를")} 추가했어요. 이 컴퓨터에서 찾았어요${r.agent.version ? ` (v${r.agent.version})` : ""}.` : `${josa(name, "을", "를")} 추가했지만 이 컴퓨터에서 "${cmd}" 명령을 찾지 못했어요. 설치한 뒤 "다시 찾기"를 누르세요.`);
      } catch (err) { return toast(err.message); }
    } else {
      S.customAgents.push({ id: "c-" + cmd.replace(/\W+/g, "") + "-" + Date.now().toString(36), name, cmd, link, color, installed: true, custom: true });
      save(); toast(`${josa(name, "을", "를")} 추가했어요. 새 작업 창에서 고를 수 있어요.`);
    }
    renderAgentList();
    $("#aa-name").value = ""; $("#aa-cmd").value = "";
  });
  $("#agents-refresh").addEventListener("click", async () => {
    if (!API) return toast("서버 없이 열어서 찾을 수 없어요. ./run.sh 로 켜 주세요.");
    await loadAgents(true); renderAgentList(); render();
    const n = agents().filter((a) => a.installed).length;
    toast(`다시 찾았어요. 이 컴퓨터에 있는 에이전트 ${n}개.`);
  });
  function hslHex(h, s, l) {
    s /= 100; l /= 100;
    const f = (n) => { const k = (n + h / 30) % 12; const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, "0"); };
    return `#${f(0)}${f(8)}${f(4)}`;
  }
  /* 이 폴더에서 항상 허용한 일 */
  async function renderAllow() {
    const ul = $("#allow-list");
    if (!API) { ul.innerHTML = '<li class="none">서버로 켰을 때 보여요.</li>'; return; }
    try {
      const { rules } = await api("GET", "/api/allow");
      $("#allow-count").textContent = rules.length ? String(rules.length) : "";
      ul.innerHTML = rules.length ? rules.map((r) => `<li><div><strong>${esc(r.label)}</strong><span class="hint">${esc(base(r.folder))}</span></div>
        <button type="button" class="btn small" data-allow-del="${esc(r.id)}">지우기</button></li>`).join("") : '<li class="none">아직 없어요.</li>';
    } catch (e) { ul.innerHTML = `<li class="none">${esc(e.message)}</li>`; }
  }
  $("#allow-list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-allow-del]"); if (!b) return;
    try { await api("DELETE", `/api/allow/${b.dataset.allowDel}`); toast("지웠어요. 다음부터 다시 물어볼게요."); renderAllow(); } catch (err) { toast(err.message); }
  });

  function showTab(name) {
    $$(".set-tabs [data-tab]", dSet).forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    $$(".set-pane", dSet).forEach((p) => (p.hidden = p.dataset.pane !== name));
  }
  $(".set-tabs", dSet).addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab); });
  function openSettings(toAgents) {
    syncSettingsForm(); renderAllow(); closeSide();
    showTab(toAgents ? "agents" : "screen");
    dSet.showModal();
    $('.set-tabs [aria-selected="true"]', dSet).focus();
  }
  $("#open-settings").addEventListener("click", () => openSettings(false));
  $("#export-theme").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ app: "아틀리에", version: 4, settings: S }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "theme.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("theme.json으로 저장했어요.");
  });
  $("#import-theme").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result).settings || {};
        for (const k of Object.keys(DEFAULTS)) {
          if (!(k in data)) continue;
          const want = DEFAULTS[k], got = data[k];
          if (Array.isArray(want) ? Array.isArray(got) : typeof got === typeof want && got !== null) S[k] = got;
        }
        applySettings(); save(); syncSettingsForm(); render(); toast("설정 파일을 불러왔어요.");
      } catch (_) { toast("설정 파일을 읽지 못했어요. theme.json 파일이 맞는지 확인해 주세요."); }
      e.target.value = "";
    };
    r.readAsText(file);
  });
  $("#reset-theme").addEventListener("click", () => { S = structuredClone(DEFAULTS); applySettings(); save(); syncSettingsForm(); render(); toast("처음 설정으로 돌렸어요."); });

  /* 알림 */
  let toastTimer;
  function toast(msg, actLabel, act) {
    const el = $("#toast");
    // 대화상자가 열려 있으면 그 안에 띄운다 (대화상자는 맨 위 층이라 밖의 알림이 가려짐)
    const host = $("dialog[open]") || document.body;
    if (el.parentElement !== host) host.appendChild(el);
    el.innerHTML = `<span>${esc(msg)}</span>${actLabel ? `<button type="button" class="btn link">${esc(actLabel)}</button>` : ""}`;
    if (actLabel) $("button", el).onclick = () => { act(); el.classList.remove("show"); };
    el.classList.add("show"); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 4500);
  }

  /* 시작 */
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applySettings);
  applySettings(); render();
  // 서버로 켰으면 실제로 설치된 에이전트를 받아 다시 그린다
  if (API) {
    // 서버에 저장된 설정을 먼저 받는다 (다른 브라우저에서 바꾼 것도 따라온다)
    settingsReadyDone(api("GET", "/api/settings").then(({ settings }) => {
      for (const k of Object.keys(DEFAULTS)) if (k in settings && k !== "model") S[k] = settings[k];
      try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {}
      applySettings(); render();
    }).catch(() => {}));
    loadAgents().then(render); connect();
  }
})();
