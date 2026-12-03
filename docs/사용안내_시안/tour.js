// 처음 켰을 때 사용 안내 (PRD 16.1 시안). 실제 앱 화면(예시 데이터) 위에서 하나씩 짚어 준다.
// 실제 앱에 넣을 때: 진행 상태는 settings에 저장, "설정 → 도움말 → 사용 안내 다시 보기"로 다시 연다.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const agents = (window.MOCK && window.MOCK.agents) || [];
  const agentList = `<ul class="tour__agents">${agents.map((a) => `<li><b>${a.name}</b>${a.installed
    ? '<span class="ok">✓ 준비됐어요</span>'
    : '<span><span class="no">설치 안 됨</span> · <a href="#" onclick="return false">설치 방법</a></span>'}</li>`).join("")}</ul>`;

  const STEPS = [
    { title: "두레에 오신 걸 환영해요 👋",
      body: `<p>몇 번만 눌러 보면 첫 결과물까지 만들 수 있어요. 2분이면 돼요.</p><p><b>이 컴퓨터에서 찾은 에이전트</b></p>${agentList}<p style="font-size:13px;color:#8a83a0">설치 안 된 에이전트는 나중에 설치해도 돼요.</p>`,
      go: "시작하기" },
    { target: "#open-new", mode: "click",
      title: "첫 대화를 시작해요", body: "<p>오른쪽 위 <b>새 대화</b>를 눌러 보세요.</p>" },
    { target: "#pick-agent",
      title: "일을 맡길 에이전트를 골라요", body: "<p>처음이라면 <b>Claude Code</b>를 추천해요. 대화마다 에이전트 하나가 일해요.</p>" },
    { target: ".folder-pick",
      title: "결과물이 저장될 폴더예요", body: "<p><b>내 컴퓨터</b>를 누르면 폴더 창이 <b>에이전트작업</b> 폴더에서 열려요. 그 안에서 <b>새 폴더</b>를 만들어 고르면 돼요.</p><p>에이전트는 <b>고른 폴더 안에서만</b> 일해요.</p>" },
    { target: "#new-ok",
      title: "이제 대화를 열어요", body: "<p>평소엔 여기를 누르면 돼요. 이번엔 예시라 이미 만들어 둔 대화를 열어 드릴게요.</p>",
      onNext: () => { $("#dlg-new")?.close(); $('#side [data-act="open-group"]')?.click(); } },
    { target: "#panes .composer textarea",
      title: "하고 싶은 일을 적어요", body: `<p>말하듯 쓰면 돼요. 이런 걸 맡겨 보세요.</p><div class="tour__chips">${["동네 빵집 메뉴판 홈페이지 만들어 줘", "사진 폴더를 종류별로 정리해 줘", "가계부 엑셀 월별 합계 내 줘"].map((t) => `<button type="button" data-fill="${t}">${t}</button>`).join("")}</div>` },
    { target: "#panes .b-perm",
      title: "해도 될까요? 카드", body: "<p>에이전트가 파일을 고치거나 무언가를 설치하기 전에 이렇게 물어요.</p><p><b>허용</b> 한 번만 · <b>거부</b> 하지 않기 · <b>항상 허용</b> 이 폴더에서는 다시 묻지 않기. 빨간 카드는 되돌리기 어려운 일이라 \"항상 허용\"이 없어요.</p>" },
    { target: "#toggle-preview",
      title: "결과를 바로 열어 봐요", body: "<p>에이전트가 만든 화면은 <b>미리보기</b>로 바로 볼 수 있어요.</p>" },
    { target: "#bell",
      title: "확인을 기다리는 일은 여기에", body: "<p>내 확인이 필요한 일이 종 모양에 모여요. 설정 → 알림에서 <b>Slack · Discord · Telegram · 카카오톡</b>으로도 받을 수 있어요.</p>" },
    { title: "준비 끝! 🎉",
      body: `<p>이제 혼자서도 쓸 수 있어요. 다음에 해 볼 만한 것:</p><ul class="tour__next-list"><li><b>새 프로젝트</b>로 여러 에이전트가 같이 일하게 하기</li><li>설정 → 알림에서 <b>메신저 연결</b></li><li>설정 → <b>휴대폰 연결</b>로 밖에서도 보기</li><li>⋯ 메뉴 → <b>VS Code로 열기</b></li></ul><p style="font-size:13px;color:#8a83a0;margin-top:10px">이 안내는 설정 → 도움말에서 언제든 다시 볼 수 있어요.</p>`,
      go: "끝내기" },
  ];

  const root = document.createElement("div");
  root.className = "tour"; root.setAttribute("popover", "manual");
  root.innerHTML = '<div class="tour__spot"></div><div class="tour__card" role="dialog" aria-live="polite"></div>';
  document.body.appendChild(root);
  const spot = $(".tour__spot", root), card = $(".tour__card", root);
  let i = -1, raf = 0;

  const raise = () => { try { root.hidePopover(); } catch (_) {} try { root.showPopover(); } catch (_) {} };   // 열린 대화상자보다 위로
  const target = () => (STEPS[i].target ? $(STEPS[i].target) : null);

  function place() {
    const t = target(), pad = 6;
    if (!t) {
      spot.classList.add("is-none"); card.classList.add("is-center");
      card.style.left = `${(innerWidth - card.offsetWidth) / 2}px`; card.style.top = `${Math.max(16, (innerHeight - card.offsetHeight) / 2)}px`;
    } else {
      const r = t.getBoundingClientRect();
      spot.classList.remove("is-none"); card.classList.remove("is-center");
      Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
      const cw = card.offsetWidth, ch = card.offsetHeight, gap = 16;
      let top = r.bottom + gap;                                    // 기본: 아래
      if (top + ch > innerHeight - 12) top = r.top - ch - gap;     // 아래 자리가 없으면 위
      if (top < 12) top = Math.min(innerHeight - ch - 12, Math.max(12, r.top));   // 위도 없으면 옆
      let left = Math.min(Math.max(12, r.left + r.width / 2 - cw / 2), innerWidth - cw - 12);
      if (top === Math.max(12, r.top) && r.right + gap + cw < innerWidth) left = r.right + gap;
      card.style.left = `${left}px`; card.style.top = `${top}px`;
    }
    raf = requestAnimationFrame(place);
  }

  function show(n) {
    i = n;
    if (i >= STEPS.length) return end();
    const s = STEPS[i];
    const t = target();
    t?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    const dots = STEPS.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("");
    card.innerHTML = `<p class="tour__step">${i + 1} / ${STEPS.length}</p><h3 class="tour__title">${s.title}</h3><div class="tour__body">${s.body}</div>
      <div class="tour__foot"><div class="tour__dots" aria-hidden="true">${dots}</div><div class="tour__btns">
      ${i < STEPS.length - 1 ? '<button type="button" class="tour__skip">건너뛰기</button>' : ""}
      ${s.mode === "click" ? '<span class="tour__wait">눌러 보세요 ↑</span>' : `<button type="button" class="tour__go">${s.go || "다음"}</button>`}</div></div>`;
    $(".tour__skip", card)?.addEventListener("click", end);
    $(".tour__go", card)?.addEventListener("click", () => { s.onNext?.(); setTimeout(() => { raise(); show(i + 1); }, s.onNext ? 350 : 0); });
    card.querySelectorAll("[data-fill]").forEach((b) => b.addEventListener("click", () => { const ta = target(); if (ta) { ta.value = b.dataset.fill; ta.focus(); } }));
    raise();
    $(".tour__go", card)?.focus();
  }

  // "눌러 보세요" 단계: 짚은 곳을 누르면 다음으로
  document.addEventListener("click", (e) => {
    if (i < 0 || STEPS[i]?.mode !== "click") return;
    const t = target();
    if (t && t.contains(e.target)) setTimeout(() => { raise(); show(i + 1); }, 300);
  }, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && i >= 0 && !document.querySelector("dialog[open]")) end(); });

  function start() { $(".tour-restart")?.remove(); cancelAnimationFrame(raf); raise(); show(0); place(); }
  function end() {
    cancelAnimationFrame(raf); i = -1;
    try { root.hidePopover(); } catch (_) {}
    try { localStorage.setItem("dure-tour-done", "1"); } catch (_) {}
    const b = document.createElement("button"); b.className = "tour-restart"; b.type = "button"; b.textContent = "사용 안내 다시 보기";
    b.addEventListener("click", start); document.body.appendChild(b);
  }
  setTimeout(start, 600);   // 처음 켰을 때 (시안은 매번 보여 줌)
})();
