(() => {
  "use strict";
  const M = window.MOCK;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  if (!isMac) $$("kbd.mod").forEach((k) => (k.textContent = "Ctrl"));

  /* ---------- 설정 ---------- */
  const DEFAULTS = {
    theme: "system", font: "pretendard", size: 15, leading: 1.6, density: "cozy", cAccent: "#25364d",
    visual: "diagram", when: "auto", reduceMotion: false, agentColors: {}, agentAuth: {}, customAgents: [],
    notifyDone: true, notifyWait: true, notifySound: false, notifyWhen: "away", notifyContent: "fact", channels: {}
  };
  /* 메신저 알림 4종 (사용자 확정). 카카오 '나에게 보내기'는 폰 알림이 안 울릴 수 있음 */
  const CHANNELS = [
    { id: "telegram", name: "텔레그램", need: "봇 토큰", note: "무료, 폰 알림이 바로 와요. 가장 쉬워요" },
    { id: "discord", name: "디스코드", need: "웹훅 주소", note: "무료, 채널에 알림이 와요" },
    { id: "slack", name: "슬랙", need: "웹훅 주소", note: "무료, 채널에 알림이 와요" },
    { id: "kakao", name: "카카오톡 나에게 보내기", need: "카카오 로그인", note: "메모로 저장돼서 폰 알림이 안 울릴 수 있어요" }
  ];
  const FONTS = {
    pretendard: ["https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css", "'Pretendard Variable', Pretendard"],
    plex: ["https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+KR:wght@400;500;600;700&display=swap", "'IBM Plex Sans KR'"],
    noto: ["https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700&display=swap", "'Noto Sans KR'"],
    gowun: ["https://fonts.googleapis.com/css2?family=Gowun+Dodum&display=swap", "'Gowun Dodum'"],
    myeongjo: ["https://fonts.googleapis.com/css2?family=Nanum+Myeongjo:wght@400;700;800&display=swap", "'Nanum Myeongjo'"]
  };
  const KEY = "agentdesk.settings.v2";
  let S = structuredClone(DEFAULTS);
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (_) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {} };

  /* 에이전트 목록 = 찾은 것 + 직접 추가한 것 */
  const agents = () => [...M.agents, ...S.customAgents];
  const agent = (id) => agents().find((a) => a.id === id) || { id, name: id, color: "#667085", link: "?" };
  const color = (id) => S.agentColors[id] || agent(id).color;
  const ruleFile = (id) => ({ claude: "CLAUDE.md", gemini: "GEMINI.md" }[id] || "AGENTS.md");

  function applySettings() {
    const root = document.documentElement;
    if (S.theme === "system") delete root.dataset.theme; else root.dataset.theme = S.theme;
    root.dataset.density = S.density;
    root.dataset.motion = S.reduceMotion ? "reduce" : "full";
    const f = FONTS[S.font] || FONTS.pretendard;
    $("#font-link").href = f[0];
    root.style.setProperty("--font", `${f[1]}, system-ui, sans-serif`);
    root.style.setProperty("--fs", S.size + "px");
    root.style.setProperty("--lh", S.leading);
    root.style.setProperty("--accent", S.cAccent);
    const cs = agents().filter((a) => a.installed !== false).slice(0, 4).map((a) => color(a.id));
    $("#brand-mark").style.background = `conic-gradient(${cs.map((c, i) => `${c} ${(i / cs.length) * 100}% ${((i + 1) / cs.length) * 100}%`).join(",")})`;
  }

  /* ---------- 상태 ---------- */
  const state = {
    panes: structuredClone(M.panes), groups: structuredClone(M.groups),
    view: "all", cols: 3, maxId: null, selected: new Set(), nextId: 10
  };
  const STATUS = { idle: "기다리는 중", working: "일하는 중", waiting: "내 확인이 필요해요", done: "끝났어요" };
  const WAY = { split: "역할 분담", together: "같이" };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function md(src) {
    const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`(.+?)`/g, "<code>$1</code>");
    let out = "", list = false;
    for (const l of src.split("\n")) {
      if (/^- /.test(l)) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inline(l.slice(2))}</li>`; continue; }
      if (list) { out += "</ul>"; list = false; }
      if (l.trim()) out += `<p>${inline(l)}</p>`;
    }
    return out + (list ? "</ul>" : "");
  }
  const base = (p) => p.split("/").pop();
  /* 받침에 따라 조사 고르기: josa("텔레그램", "을", "를") → "텔레그램을". "으로"는 ㄹ 받침이면 "로" */
  function josa(word, withFinal, without) {
    const c = word.charCodeAt(word.length - 1) - 0xac00;
    if (c < 0 || c > 11171) return word + without;
    const fin = c % 28;
    if (withFinal === "으로" && fin === 8) return word + "로";
    return word + (fin ? withFinal : without);
  }
  const findPane = (id) => state.panes.find((p) => p.id === id);
  const findGroup = (id) => state.groups.find((g) => g.id === id);
  const members = (g) => state.panes.filter((p) => p.group === g.id);
  const soloPanes = () => state.panes.filter((p) => !p.group);
  const ICON_FOLDER = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.8 2H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  const ICON_UNLINK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11.5 4.7l.9-.9a3 3 0 0 1 4.2 4.2l-2.6 2.6M8.5 15.3l-.9.9a3 3 0 0 1-4.2-4.2l2.6-2.6M3 3l14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const ICON_LINK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

  /* 창의 역할 표시 */
  function roleOf(p) {
    const g = p.group && findGroup(p.group);
    if (!g) return "혼자 작업";
    if (g.way === "together") return "같이 만들기";
    return g.maker === p.id ? "만들기 담당" : "검토만";
  }

  /* ---------- 블록 그리기 (모델은 짧은 명세, 그림은 화면이) ---------- */
  const STEP = { done: "끝남", doing: "하는 중", todo: "남음" };
  function renderBlock(b) {
    const vis = S.visual;
    const anim = vis === "motion" && !S.reduceMotion ? " animate" : "";
    switch (b.type) {
      case "text": return `<div class="b-text">${md(b.md)}</div>`;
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
        return `<div class="b-handoff ${b.dir}" style="--other:${color(b.other)}">
          <p class="ho-head">${b.dir === "out" ? `<span class="ho-name">${esc(o.name)}</span>에게 보냄` : `<span class="ho-name">${esc(o.name)}</span>에게서 받음`}</p>
          <p>${esc(b.text)}</p></div>`;
      }
      case "permission": {
        if (b.decided) return `<div class="b-decided ${b.decided}">${b.decided === "allow" ? "허용함" : "거부함"}: ${esc(b.title)}</div>`;
        return `<div class="b-perm${b.danger ? " danger" : ""}" id="${b.id}" tabindex="-1">
          <p class="perm-title">${b.danger ? '<span class="warn">조심</span>' : ""}${esc(b.title)}</p>
          <p>${esc(b.plain)}</p>
          <details><summary>실제로 실행할 명령 보기</summary><code>${esc(b.cmd)}</code></details>
          <div class="perm-btns">
            <button type="button" class="btn ${b.danger ? "danger" : "primary"}" data-act="allow" data-perm="${b.id}">허용</button>
            <button type="button" class="btn ghost" data-act="deny" data-perm="${b.id}">거부</button>
            ${b.danger ? "" : `<button type="button" class="btn link" data-act="always" data-perm="${b.id}">이 폴더에서는 항상 허용</button>`}
          </div></div>`;
      }
    }
    return "";
  }
  function renderMsg(m) {
    if (m.who === "me") return `<div class="msg me">${m.toGroup ? '<p class="to-group">묶음 전체에</p>' : ""}<p>${esc(m.text)}</p></div>`;
    if (m.who === "shared") return `<div class="msg shared" style="--other:${color(m.from)}"><p class="sh-head">내가 <span class="ho-name">${esc(agent(m.from).name)}</span>에게 한 말을 같이 봐요</p><p>${esc(m.text)}</p></div>`;
    return `<div class="msg agent">${m.blocks.map(renderBlock).join("")}</div>`;
  }
  const MOD = isMac ? "⌘" : "Ctrl";

  function paneChips(p) {
    let out = "";
    const g = p.group && findGroup(p.group);
    if (g) {
      if (state.view !== g.id) out += `<button type="button" class="chip group" data-act="view" data-view="${g.id}">${ICON_LINK}${esc(g.name)}</button>`;
      if (g.way === "together") {
        const same = members(g).filter((q) => q.folder === p.folder);
        if (same.length > 1) out += same[0] === p ? `<span class="chip turn">지금 고치는 차례</span>` : `<span class="chip">차례 기다리는 중</span>`;
      }
    } else {
      const others = soloPanes().filter((q) => q !== p && q.folder === p.folder);
      if (others.length) out += `<span class="chip warn">같은 폴더를 ${esc(others.map((o) => agent(o.agent).name).join(", "))}도 써요. 묶어 두면 안전해요</span>`;
    }
    return out;
  }

  function renderPane(p) {
    const a = agent(p.agent);
    const isMax = state.maxId === p.id;
    const sel = state.selected.has(p.id);
    return `<article class="pane${isMax ? " max" : ""}${sel ? " selected" : ""}" data-id="${p.id}" data-status="${p.status}" style="--agent:${color(p.agent)}" aria-label="${esc(a.name)} 작업 창">
      <header class="pane-head">
        <div class="who"><span class="agent-name">${esc(a.name)}</span><span class="role">${roleOf(p)}</span></div>
        <div class="pane-tools">
          ${p.group
            ? `<button type="button" class="icon-btn pick-btn" data-act="leave" aria-label="묶음에서 빼기" title="묶음에서 빼기">${ICON_UNLINK}</button>`
            : `<button type="button" class="icon-btn pick-btn" data-act="select" aria-pressed="${sel}" aria-label="묶을 창으로 고르기" title="묶을 창으로 고르기 (${MOD}+클릭)">${ICON_LINK}</button>`}
          <button type="button" class="icon-btn" data-act="max" aria-label="${isMax ? "원래 크기로" : "크게 보기"}" title="${isMax ? "원래 크기로" : "크게 보기"}">${isMax ? "⤡" : "⤢"}</button>
          <button type="button" class="icon-btn" data-act="close" aria-label="작업 창 닫기" title="작업 창 닫기">✕</button>
        </div>
        <p class="folder" title="${esc(p.folder)}">${ICON_FOLDER}<span>${esc(base(p.folder))}</span></p>
        <div class="badges">${paneChips(p)}</div>
      </header>
      <div class="ribbon" role="status"><span class="ribbon-bar"></span><span class="ribbon-text">${STATUS[p.status]}</span></div>
      <div class="msgs">${p.messages.map(renderMsg).join("") || `<p class="empty">아직 대화가 없어요. 아래에 부탁할 일을 적어 보세요.</p>`}</div>
      <form class="composer">
        <textarea rows="2" placeholder="${esc(a.name)}에게 부탁하기" aria-label="${esc(a.name)}에게 보낼 내용"></textarea>
        <button class="btn primary" type="submit">보내기</button>
      </form>
      <footer class="pane-foot">이번 대화 약 ${p.tokens.toLocaleString("ko-KR")} 토큰</footer>
    </article>`;
  }

  function visiblePanes() {
    if (state.view === "all") return state.panes;
    if (state.view === "solo") return soloPanes();
    return state.panes.filter((p) => p.group === state.view);
  }

  function render(keepScroll = true) {
    if (state.view !== "all" && state.view !== "solo" && !findGroup(state.view)) state.view = "all";
    const box = $("#panes");
    const scrolls = {}, drafts = {};
    const focusedId = document.activeElement?.matches?.(".composer textarea") ? document.activeElement.closest(".pane").dataset.id : null;
    $$(".pane", box).forEach((el) => {
      if (keepScroll) scrolls[el.dataset.id] = $(".msgs", el).scrollTop;
      drafts[el.dataset.id] = $(".composer textarea", el).value;
    });
    const list = visiblePanes();
    if (state.maxId && !list.some((p) => p.id === state.maxId)) state.maxId = null;
    box.classList.toggle("has-max", !!state.maxId);
    box.innerHTML = list.length ? list.map(renderPane).join("") : emptyView();
    fitCols();
    $$(".pane", box).forEach((el) => {
      const m = $(".msgs", el);
      m.scrollTop = el.dataset.id in scrolls ? scrolls[el.dataset.id] : m.scrollHeight;
      const ta = $(".composer textarea", el);
      if (drafts[el.dataset.id]) ta.value = drafts[el.dataset.id];
      if (focusedId === el.dataset.id) ta.focus({ preventScroll: true });
    });
    renderViews(); renderViewBar(); renderSide(); renderSelBar();
  }
  function emptyView() {
    if (state.view === "solo") return `<div class="no-panes"><p>혼자 작업하는 창이 없어요.</p><button class="btn primary" data-act="new">새 작업 창 열기</button></div>`;
    return `<div class="no-panes"><p>열린 작업 창이 없어요.</p><button class="btn primary" data-act="new">새 작업 창 열기</button></div>`;
  }

  function fitCols() {
    const box = $("#panes");
    box.style.setProperty("--cols", Math.max(1, Math.min(state.cols, Math.floor(box.clientWidth / 320) || 1)));
  }
  window.addEventListener("resize", fitCols);

  /* 보기 탭: 전체 / 혼자 작업 / 묶음별 */
  function renderViews() {
    const waitingIn = (ps) => ps.some((p) => p.status === "waiting");
    const tab = (id, label, ps, extra = "") =>
      `<button type="button" class="view-tab${state.view === id ? " on" : ""}" data-act="view" data-view="${id}" aria-current="${state.view === id}" ${extra}>
        ${label}<span class="n">${ps.length}</span>${waitingIn(ps) ? '<span class="need" title="확인이 필요한 창이 있어요"></span>' : ""}</button>`;
    $("#views").innerHTML = tab("all", "전체", state.panes) + tab("solo", "혼자 작업", soloPanes()) +
      state.groups.map((g) => tab(g.id, `${ICON_LINK}${esc(g.name)}`, members(g), 'data-group="1"')).join("");
    const v = $("#views"), on = $(".view-tab.on", v);
    if (on) {
      const d = on.getBoundingClientRect(), c = v.getBoundingClientRect();
      if (d.left < c.left || d.right > c.right) v.scrollLeft += d.left - c.left - 8;
    }
  }

  function renderViewBar() {
    const bar = $("#view-bar");
    const g = findGroup(state.view);
    if (!g) {
      delete bar.dataset.key;
      const how = matchMedia("(hover: none)").matches
        ? `${ICON_LINK} 버튼으로 창을 고른 뒤 "묶기"를 누르세요.`
        : `<kbd>${MOD}</kbd>를 누른 채 창을 차례로 클릭하세요. 손을 떼면 묶여요.`;
      bar.innerHTML = `<p>${state.view === "solo" ? "다른 창과 상관없이 각자 일하는 창이에요." : "모든 작업 창이에요."} 같이 일할 창은 ${how}</p>`;
      return;
    }
    const ms = members(g);
    const folders = [...new Set(ms.map((p) => p.folder))];
    const makerFolder = (findPane(g.maker) || ms[0]).folder;
    // 막대 내용이 그대로면 다시 그리지 않는다 (입력 중인 글자·포커스 유지)
    const key = JSON.stringify([g, ms.map((p) => [p.id, p.agent, p.folder]), S.agentColors]);
    if (bar.dataset.key === key) return;
    bar.dataset.key = key;
    const draft = $(".gcompose input", bar)?.value || "";
    bar.innerHTML = `<div class="gbar">
      <div class="gbar-main">
        <label class="gname">${ICON_LINK}<input type="text" value="${esc(g.name)}" data-act="rename" aria-label="묶음 이름" size="${Math.max(6, g.name.length * 2 + 1)}"></label>
        <span class="gbar-agents">${ms.map((p) => `<span style="--agent:${color(p.agent)}">${esc(agent(p.agent).name)}</span>`).join("")}</span>
        <span class="gbar-folder">${ICON_FOLDER}${folders.length === 1 ? esc(base(folders[0])) : `각자 폴더 ${folders.length}개`}</span>
      </div>
      <div class="gbar-ctl">
        <div class="seg" role="group" aria-label="같이 일하는 방식">
          ${Object.entries(WAY).map(([k, v]) => `<button type="button" data-act="way" data-way="${k}" aria-pressed="${g.way === k}">${v}</button>`).join("")}
        </div>
        ${g.way === "split" ? `<label class="maker">만들기 담당 <select data-act="maker">${ms.map((p) => `<option value="${p.id}"${g.maker === p.id ? " selected" : ""}>${esc(agent(p.agent).name)}</option>`).join("")}</select></label>` : ""}
        <button type="button" class="btn ghost small" data-act="ungroup">묶음 풀기</button>
      </div>
      ${folders.length > 1 && !g.keepFolders ? `<div class="gnotice" role="note">
        <span>폴더가 서로 달라요. 같은 일을 하려면 한 폴더로 모으는 게 안전해요.</span>
        <button type="button" class="btn small primary" data-act="merge-folder">${esc(base(makerFolder))} 폴더로 모으기</button>
        <button type="button" class="btn small ghost" data-act="keep-folder">각자 폴더 그대로</button></div>` : ""}
      <form class="gcompose">
        <input type="text" placeholder="묶음 전체에 부탁하기 (모든 에이전트가 같이 봐요)" aria-label="묶음 전체에 보낼 내용" value="${esc(draft)}">
        <button class="btn primary" type="submit">모두에게 보내기</button>
      </form></div>`;
  }

  function renderSide() {
    const todos = [];
    state.panes.forEach((p) => p.messages.forEach((m) => (m.blocks || []).forEach((b) => {
      if (b.type === "permission" && !b.decided) todos.push({ p, b });
    })));
    $("#todo-list").innerHTML = todos.length ? todos.map(({ p, b }) =>
      `<li><button type="button" class="todo${b.danger ? " danger" : ""}" data-act="goto" data-pane="${p.id}" data-perm="${b.id}" style="--agent:${color(p.agent)}">
        <span class="todo-agent">${esc(agent(p.agent).name)}</span><span>${esc(b.title)}</span></button></li>`).join("")
      : `<li class="none">지금은 없어요.</li>`;
    const item = (p) => `<li><button type="button" class="pane-link${state.selected.has(p.id) ? " selected" : ""}" data-act="goto" data-pane="${p.id}" style="--agent:${color(p.agent)}" data-status="${p.status}">
        <span class="pl-name">${esc(agent(p.agent).name)}</span><span class="pl-folder">${esc(base(p.folder))}</span><span class="pl-status">${STATUS[p.status]}</span></button></li>`;
    const solo = soloPanes();
    $("#pane-tree").innerHTML =
      `<h2>혼자 작업</h2><ul>${solo.length ? solo.map(item).join("") : '<li class="none">없어요.</li>'}</ul>` +
      state.groups.map((g) => `<h2 class="g-head">${ICON_LINK}${esc(g.name)} <span>${WAY[g.way]}</span></h2><ul class="g-list">${members(g).map(item).join("")}</ul>`).join("");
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

  /* ---------- 가짜 에이전트 동작 ---------- */
  function agentReply(p, blocks, extraTokens) {
    p.status = "working"; render();
    setTimeout(() => {
      const msg = { who: "agent", blocks: [] };
      p.messages.push(msg);
      const [first, ...rest] = blocks;
      const finish = () => {
        msg.blocks.push(...rest);
        const pending = p.messages.some((m) => (m.blocks || []).some((b) => b.type === "permission" && !b.decided));
        p.status = pending ? "waiting" : "done"; p.tokens += extraTokens; render();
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
    const seeing = !document.hidden && visiblePanes().includes(p) && !(state.maxId && state.maxId !== p.id);
    if (S.notifyWhen === "away" && seeing) return;
    const name = agent(p.agent).name;
    const msg = kind === "done" ? `${name}가 일을 끝냈어요.` : `${name}가 내 확인을 기다려요.`;
    const sent = CHANNELS.filter((c) => S.channels[c.id]).map((c) => c.name);
    toast(msg + (sent.length ? ` ${josa(sent.join(", "), "으로", "로")}도 보냈어요(시안).` : ""), "보기", () => {
      state.view = visiblePanes().includes(p) ? state.view : (p.group || "solo"); state.maxId = null; render();
      $(`.pane[data-id="${p.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    try { if (document.hidden && "Notification" in window && Notification.permission === "granted") new Notification("에이전트데스크", { body: msg }); } catch (_) {}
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
    p.messages.push({ who: "me", text });
    const g = p.group && findGroup(p.group);
    if (g) members(g).filter((q) => q !== p).forEach((q) => q.messages.push({ who: "shared", from: p.agent, text }));
    agentReply(p, repliesFor(p, text), 380 + Math.round(Math.random() * 400));
  }
  /* 묶음 전체에 부탁: 만들기 담당(같이 방식이면 모두)이 일하고, 나머지는 검토할 준비 */
  function sendGroup(g, text) {
    const makerName = agent((findPane(g.maker) || members(g)[0]).agent).name;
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
    if (how === "always") toast(`${base(p.folder)} 폴더에서는 같은 요청을 다시 묻지 않아요.`);
    const reply = how === "deny"
      ? [{ type: "text", md: "알겠어요. 그 일은 하지 않고 다른 방법을 찾을게요." }]
      : [{ type: "text", md: b.danger ? "14장을 지웠어요. 남은 사진은 **112장**이에요." : "설치했어요. 이어서 디자인을 마무리할게요." }];
    agentReply(p, reply, 240);
  }

  /* ---------- 고르기와 묶기 ---------- */
  function toggleSelect(id) {
    state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
    render();
  }
  function clearSelect() { if (state.selected.size) { state.selected.clear(); render(); } }

  /* 고른 창을 바로 묶는다. 이름·방식·폴더는 묶음 막대에서 나중에 바꾼다 */
  function linkSelected() {
    const ps = [...state.selected].map(findPane).filter(Boolean);
    state.selected.clear();
    if (ps.length < 2) { render(); if (ps.length) toast("창을 두 개 이상 클릭해야 묶여요."); return; }
    const gids = [...new Set(ps.map((p) => p.group).filter(Boolean))];
    let g, created = false;
    if (gids.length) {                         // 이미 있는 묶음에 합치기
      g = findGroup(gids[0]);
      gids.slice(1).forEach((id) => { state.panes.forEach((q) => { if (q.group === id) q.group = g.id; }); state.groups = state.groups.filter((x) => x.id !== id); });
    } else {
      g = { id: "g" + state.nextId++, name: base(ps[0].folder).replace(/-/g, " "), way: "split", maker: ps[0].id };
      state.groups.push(g); created = true;
    }
    ps.forEach((p) => (p.group = g.id));
    state.view = g.id; render();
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
    render();
    toast(`${agent(p.agent).name}를 ${g.name} 묶음에서 뺐어요.`);
  }
  function ungroup(gid, quiet) {
    const g = findGroup(gid); if (!g) return;
    const ms = members(g);
    ms.forEach((p) => (p.group = null));
    state.groups = state.groups.filter((x) => x !== g);
    state.view = "solo"; render();
    if (quiet) return;
    toast(`${g.name} 묶음을 풀었어요. 창 ${ms.length}개는 혼자 작업으로 돌아갔어요.`, "되돌리기", () => {
      ms.forEach((p) => (p.group = g.id)); state.groups.push(g); state.view = g.id; render();
    });
  }

  /* ---------- 이벤트 ---------- */
  /* ⌘(윈도우 Ctrl)를 누른 채 창을 클릭하면 고르고, 손을 떼면 묶인다 */
  const isModKey = (e) => e.key === (isMac ? "Meta" : "Control");
  document.addEventListener("click", (e) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const target = e.target.closest(".pane, .pane-link");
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
    const t = e.target.closest("[data-act]"); if (!t) return;
    const paneEl = t.closest(".pane"); const p = paneEl && findPane(paneEl.dataset.id);
    switch (t.dataset.act) {
      case "select": toggleSelect(p.id); break;
      case "leave": leave(p); break;
      case "merge-folder": {
        const g = findGroup(state.view); const ms = members(g);
        const to = (findPane(g.maker) || ms[0]).folder;
        ms.forEach((q) => (q.folder = to)); render();
        toast(`모두 ${base(to)} 폴더에서 일해요.`);
        break;
      }
      case "keep-folder": findGroup(state.view).keepFolders = true; render(); toast("각자 폴더에서 일하고, 결과만 서로 주고받아요."); break;
      case "max": state.maxId = state.maxId === p.id ? null : p.id; render(); break;
      case "close": {
        const idx = state.panes.indexOf(p); state.panes.splice(idx, 1); state.selected.delete(p.id);
        const g = p.group && findGroup(p.group);
        const rest = g ? members(g) : [];
        if (g && rest.length < 2) { rest.forEach((q) => (q.group = null)); state.groups = state.groups.filter((x) => x !== g); }
        render();
        toast(`${agent(p.agent).name} 작업 창을 닫았어요.`, "되돌리기", () => {
          state.panes.splice(idx, 0, p);
          if (g && !findGroup(g.id)) { state.groups.push(g); rest.forEach((q) => (q.group = g.id)); }
          render();
        });
        break;
      }
      case "allow": case "deny": case "always": decide(p, t.dataset.perm, t.dataset.act); break;
      case "preview": openPreview(t.dataset.file); break;
      case "new": openNew(); break;
      case "view": state.view = t.dataset.view; closeSide(); render(); break;
      case "way": { const g = findGroup(state.view); g.way = t.dataset.way; render(); toast(`${g.name}: ${WAY[g.way]} 방식으로 바꿨어요.`); break; }
      case "ungroup": ungroup(state.view); break;
      case "manage-agents": $("#dlg-new").close("cancel"); openSettings(true); break;
      case "goto": {
        const pane = findPane(t.dataset.pane); closeSide();
        if (!visiblePanes().includes(pane)) { state.view = pane.group || "solo"; render(); }
        const el = $(`.pane[data-id="${pane.id}"]`); if (!el) return;
        el.scrollIntoView({ behavior: S.reduceMotion ? "auto" : "smooth", block: "nearest", inline: "nearest" });
        const target = t.dataset.perm ? $("#" + t.dataset.perm) : $("textarea", el);
        if (target) { target.scrollIntoView({ block: "nearest" }); target.focus({ preventScroll: true }); target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1200); }
        break;
      }
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.matches('[data-act="rename"]')) {
      const g = findGroup(state.view); const v = e.target.value.trim();
      if (v) { g.name = v; render(); } else e.target.value = g.name;
      return;
    }
    if (e.target.matches('[data-act="maker"]')) { const g = findGroup(state.view); g.maker = e.target.value; render(); toast(`이제 ${agent(findPane(g.maker).agent).name}만 파일을 고쳐요.`); }
  });
  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f.matches(".gcompose")) {
      e.preventDefault();
      const inp = $("input", f); const text = inp.value.trim(); if (!text) return;
      inp.value = ""; sendGroup(findGroup(state.view), text); return;
    }
    if (!f.matches(".composer")) return;
    e.preventDefault();
    const ta = $("textarea", f); const text = ta.value.trim(); if (!text) return;
    ta.value = "";
    send(findPane(f.closest(".pane").dataset.id), text);
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.matches?.(".composer textarea") && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault(); e.target.form.requestSubmit(); return;
    }
    if ($("dialog[open]")) return;
    if (isModKey(e) && !e.repeat) { state.modDown = true; document.body.classList.add("linking"); renderSelBar(); }
    else if (e.key === "Escape") { state.modPicked = false; clearSelect(); }
  });
  $("#sel-group").addEventListener("click", linkSelected);
  $("#sel-clear").addEventListener("click", clearSelect);

  $("#layout-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.cols = +b.dataset.cols; setSeg(); render();
  });
  const setSeg = () => $$("#layout-seg button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.cols === state.cols)));

  /* 미리보기 */
  function openPreview(file) {
    $("#preview").hidden = false; $("#toggle-preview").setAttribute("aria-pressed", "true");
    $("#preview-title").textContent = file || "index.html";
    $("#preview-frame").srcdoc = M.reportHtml;
    document.body.classList.add("previewing"); fitCols();
  }
  function closePreview() { $("#preview").hidden = true; $("#toggle-preview").setAttribute("aria-pressed", "false"); document.body.classList.remove("previewing"); fitCols(); }
  $("#toggle-preview").addEventListener("click", () => ($("#preview").hidden ? openPreview() : closePreview()));
  $("#preview-close").addEventListener("click", closePreview);

  /* 사이드 (좁은 화면) */
  function closeSide() { document.body.classList.remove("side-open"); }
  $("#side-open").addEventListener("click", () => document.body.classList.add("side-open"));
  $("#side-close").addEventListener("click", closeSide);
  $("#app").addEventListener("click", (e) => { if (document.body.classList.contains("side-open") && !e.target.closest(".side") && !e.target.closest("#side-open")) closeSide(); });

  /* 새 작업 창 */
  const dNew = $("#dlg-new");
  function fillAgentPicker() {
    const list = agents();
    const firstOk = list.find((a) => a.installed !== false);
    $("#pick-agent").innerHTML = list.map((a) => {
      const off = a.installed === false;
      return `<label class="pick${off ? " off" : ""}" style="--agent:${color(a.id)}"><input type="radio" name="agent" value="${a.id}"${a === firstOk ? " checked" : ""}${off ? " disabled" : ""}>
        <span class="pick-name">${esc(a.name)}</span><span class="pick-desc">${off ? "설치 안 됨" : esc(a.link)}</span></label>`;
    }).join("");
  }
  $("#folder-tree").innerHTML = M.existingFolders.map((f, i) =>
    `<li><label class="radio"><input type="radio" name="existing" value="${esc(f)}"${i === 0 ? " checked" : ""}>${ICON_FOLDER}<span>${esc(f)}</span></label></li>`).join("");
  const slug = (s) => s.trim().replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, "-");
  const updatePath = () => ($("#new-folder-path").textContent = `${M.home}/${slug($("#new-folder-name").value) || "…"}`);
  $("#new-folder-name").addEventListener("input", updatePath);
  dNew.addEventListener("change", (e) => {
    if (e.target.name === "folder") {
      $$("[data-for]", dNew).forEach((s) => (s.hidden = s.dataset.for !== e.target.value));
      $("#new-folder-name").disabled = e.target.value !== "new";
    }
    if (e.target.name === "with") $$("[data-for-with]", dNew).forEach((s) => (s.hidden = s.dataset.forWith !== e.target.value));
  });
  function openNew() {
    fillAgentPicker();
    const opts = state.groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
    $("#join-group").innerHTML = opts || "<option disabled>아직 묶음이 없어요</option>";
    $('input[name="with"][value="group"]').disabled = !state.groups.length;
    const g = findGroup(state.view);
    $(`input[name="with"][value="${g ? "group" : "solo"}"]`).click();
    if (g) $("#join-group").value = g.id;
    updatePath(); closeSide(); dNew.showModal();
  }
  $("#open-new").addEventListener("click", openNew);
  dNew.addEventListener("close", () => {
    if (dNew.returnValue !== "ok") return;
    const fd = new FormData($("#new-form"));
    const kind = fd.get("folder");
    const folder = kind === "new" ? `${M.home}/${slug($("#new-folder-name").value)}` : fd.get("existing");
    const agentId = fd.get("agent");
    const group = fd.get("with") === "group" ? $("#join-group").value : null;
    const p = { id: "p" + state.nextId++, agent: agentId, folder, group, status: "idle", tokens: 0,
      messages: [{ who: "agent", blocks: [{ type: "text", md: `**${base(folder)}** 폴더에서 일할 준비가 됐어요. 무엇을 할까요?` }] }] };
    state.panes.push(p);
    if (state.view !== "all" && state.view !== (group || "solo")) state.view = group || "solo";
    render();
    toast(kind === "new" ? `${folder} 폴더를 만들었어요.` : `${agent(agentId).name} 작업 창을 열었어요.`);
    const el = $(`.pane[data-id="${p.id}"]`); el.scrollIntoView({ block: "nearest", inline: "nearest" }); $("textarea", el).focus();
  });

  /* 설정 */
  const dSet = $("#dlg-settings");
  const TOKEN_HINT = {
    text: "도표 없이 글로만 설명해요. 토큰이 가장 적어요.",
    diagram: "에이전트는 짧은 명세만 쓰고 그림은 이 화면이 그려요. 답마다 늘어나는 토큰은 수십~수백 개 정도예요.",
    motion: "움직임도 이 화면이 만들어서 '도표 자동'과 토큰이 같아요."
  };
  function renderAgentList() {
    $("#agent-list").innerHTML = agents().map((a) => `<li class="${a.installed === false ? "off" : ""}">
      <input type="color" value="${color(a.id)}" data-agent-color="${a.id}" aria-label="${esc(a.name)} 색" ${a.installed === false ? "disabled" : ""}>
      <span class="al-name">${esc(a.name)} <code>${esc(a.cmd)}</code></span>
      <span class="al-link">${a.installed === false ? "설치 안 됨" : esc(a.link)}</span>
      ${a.custom ? `<button type="button" class="icon-btn" data-remove-agent="${a.id}" aria-label="${esc(a.name)} 빼기">✕</button>` : ""}
      ${a.installed === false ? "" : `<div class="al-auth">
        <select data-agent-auth="${a.id}" aria-label="${esc(a.name)} 로그인 방식">
          <option value="sub"${auth(a.id) === "sub" ? " selected" : ""}>구독 로그인 그대로</option>
          <option value="api"${auth(a.id) === "api" ? " selected" : ""}>API 키</option>
        </select>
        ${auth(a.id) === "api" ? `<input type="password" placeholder="API 키" aria-label="${esc(a.name)} API 키" autocomplete="off">` : ""}
      </div>`}</li>`).join("");
  }
  const auth = (id) => S.agentAuth[id] || "sub";
  function syncSettingsForm() {
    $$("[data-set]", dSet).forEach((el) => {
      const k = el.dataset.set;
      if (el.type === "checkbox") el.checked = !!S[k]; else el.value = S[k];
    });
    $('[data-out="size"]').textContent = S.size + "px";
    $('[data-out="leading"]').textContent = Number(S.leading).toFixed(1);
    $("#token-hint").textContent = TOKEN_HINT[S.visual];
    renderAgentList(); renderChannels();
  }
  function renderChannels() {
    $("#channel-list").innerHTML = CHANNELS.map((c) => {
      const on = !!S.channels[c.id];
      return `<li><div><strong>${c.name}</strong><span class="hint">${c.note}. 필요한 것: ${c.need}</span></div>
        <button type="button" class="btn small ${on ? "ghost" : "primary"}" data-channel="${c.id}" aria-pressed="${on}">${on ? "연결 끊기" : "연결"}</button></li>`;
    }).join("");
    const perm = "Notification" in window ? Notification.permission : "unsupported";
    $("#notify-perm").textContent = { granted: "허용됨: 다른 창을 보고 있어도 알려 드려요.", denied: "브라우저에서 막혀 있어요. 주소창 왼쪽 자물쇠에서 알림을 허용해 주세요.", default: "허용하면 다른 프로그램을 쓰고 있을 때도 알려 드려요.", unsupported: "이 브라우저는 화면 밖 알림을 지원하지 않아요." }[perm];
    $("#ask-notify").hidden = perm !== "default";
  }
  dSet.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset.agentColor) { S.agentColors[el.dataset.agentColor] = el.value; applySettings(); save(); render(); return; }
    if (el.dataset.agentAuth) { S.agentAuth[el.dataset.agentAuth] = el.value; save(); renderAgentList(); return; }
    const k = el.dataset.set; if (!k) return;
    S[k] = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
    applySettings(); save(); syncSettingsForm();
    if (["visual", "reduceMotion"].includes(k)) render();
  });
  $("#ask-notify").addEventListener("click", async () => {
    try { await Notification.requestPermission(); } catch (_) {}
    renderChannels();
  });
  dSet.addEventListener("click", (e) => {
    const ch = e.target.closest("[data-channel]");
    if (ch) {
      const c = CHANNELS.find((x) => x.id === ch.dataset.channel);
      S.channels[c.id] = !S.channels[c.id]; save(); renderChannels();
      toast(S.channels[c.id] ? `${josa(c.name, "을", "를")} 연결했어요. (시안이라 실제로 보내지는 않아요)` : `${c.name} 연결을 끊었어요.`);
      return;
    }
    const rm = e.target.closest("[data-remove-agent]"); if (!rm) return;
    const id = rm.dataset.removeAgent;
    if (state.panes.some((p) => p.agent === id)) return toast("이 에이전트의 작업 창을 먼저 닫아 주세요.");
    S.customAgents = S.customAgents.filter((a) => a.id !== id); save(); renderAgentList(); applySettings();
  });
  $("#aa-add").addEventListener("click", () => {
    const name = $("#aa-name").value.trim(), cmd = $("#aa-cmd").value.trim();
    if (!name || !cmd) return toast("이름과 실행 명령을 모두 적어 주세요.");
    const id = "c-" + cmd.replace(/\W+/g, "") + "-" + Date.now().toString(36);
    const hue = Math.floor(Math.random() * 360);
    S.customAgents.push({ id, name, cmd, link: $("#aa-link").value, color: hslHex(hue, 45, 42), installed: true, custom: true });
    save(); renderAgentList(); applySettings();
    $("#aa-name").value = ""; $("#aa-cmd").value = "";
    toast(`${name}을(를) 추가했어요. 새 작업 창에서 고를 수 있어요.`);
  });
  function hslHex(h, s, l) {
    s /= 100; l /= 100;
    const f = (n) => { const k = (n + h / 30) % 12; const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, "0"); };
    return `#${f(0)}${f(8)}${f(4)}`;
  }
  function openSettings(toAgents) {
    syncSettingsForm(); closeSide(); dSet.showModal();
    if (toAgents) { $("#agents-sec").scrollIntoView({ block: "start" }); $("#agents-sec details").open = true; $("#aa-name").focus(); }
  }
  $("#open-settings").addEventListener("click", () => openSettings(false));
  $("#export-theme").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ app: "에이전트데스크", version: 2, settings: S }, null, 2)], { type: "application/json" });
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

  /* 공통 지시: 에이전트마다 읽는 지시 파일 이름이 다르다 */
  const dRules = $("#dlg-rules");
  $("#rules-text").value = M.rules;
  $("#open-rules").addEventListener("click", () => {
    const map = {};
    agents().filter((a) => a.installed !== false).forEach((a) => (map[ruleFile(a.id)] ||= []).push(a.name));
    $("#rule-files").innerHTML = Object.entries(map).map(([f, ns]) =>
      `<label class="check"><input type="checkbox" checked value="${f}"> ${f} <small>${esc(ns.join(", "))}</small></label>`).join("");
    closeSide(); dRules.showModal();
  });
  dRules.addEventListener("close", () => {
    if (dRules.returnValue !== "ok") return;
    const files = $$("#rule-files input:checked").map((i) => i.value);
    toast(files.length ? `${files.join(", ")}에 적용했어요. (시안이라 실제 파일은 바뀌지 않아요)` : "적용할 파일을 하나 이상 골라 주세요.");
  });

  /* 알림 */
  let toastTimer;
  function toast(msg, actLabel, act) {
    const el = $("#toast");
    el.innerHTML = `<span>${esc(msg)}</span>${actLabel ? `<button type="button" class="btn link">${esc(actLabel)}</button>` : ""}`;
    if (actLabel) $("button", el).onclick = () => { act(); el.classList.remove("show"); };
    el.classList.add("show"); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 4500);
  }

  /* 시작 */
  applySettings(); setSeg(); render(false);
  if (document.fonts) document.fonts.ready.then(() => $$(".msgs").forEach((m) => (m.scrollTop = m.scrollHeight)));
})();
