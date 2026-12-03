/* [휴대폰 시안] 설정 → 휴대폰 칸의 여러 상태. ?phone=off|setup|qr|confirm|on 으로 바로 연다 */
(() => {
  const q = new URLSearchParams(location.search), state = q.get("phone");
  const sec = document.getElementById("phone-sec");
  const ok = (on, text, help) => `<li class="ph-check ${on ? "on" : ""}"><span class="ph-dot" aria-hidden="true">${on ? "✓" : "!"}</span><span><b>${text}</b>${help ? `<small>${help}</small>` : ""}</span></li>`;
  const qr = () => {   // 시안용 무늬 (진짜 QR 아님)
    let r = 7, cells = ""; const n = 29;
    const fixed = (x, y) => (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      r = (r * 1103515245 + 12345) & 0x7fffffff;
      if (!fixed(x, y) && r % 5 < 2) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    }
    const eye = (x, y) => `<rect x="${x}" y="${y}" width="7" height="7"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
    return `<svg class="ph-qr" viewBox="-2 -2 33 33" role="img" aria-label="QR (시안용 그림)"><rect x="-2" y="-2" width="33" height="33" fill="#fff"/><g fill="currentColor">${cells}${eye(0, 0)}${eye(n - 7, 0)}${eye(0, n - 7)}</g></svg>`;
  };
  const toggle = (on) => `<label class="check ph-toggle"><input type="checkbox" ${on ? "checked" : ""}> 휴대폰 연결 ${on ? "켜짐" : "켜기"}</label>`;
  const views = {
    off: `${toggle(false)}
      <p class="hint">켜면 내 Tailscale 네트워크 안의 휴대폰에서만 두레를 볼 수 있어요. 휴대폰에서는 대화 보기, 권한 허용·거부, 짧은 부탁만 돼요.</p>
      <p class="sub-h">준비</p>
      <ul class="ph-checks">${ok(true, "Tailscale 앱이 있어요")}${ok(true, "Tailscale에 로그인돼 있어요")}${ok(true, "HTTPS 인증서가 켜져 있어요")}</ul>`,
    setup: `${toggle(false)}
      <p class="sub-h">준비</p>
      <ul class="ph-checks">${ok(true, "Tailscale 앱이 있어요")}${ok(false, "Tailscale에 로그인해 주세요", "메뉴 막대의 Tailscale 아이콘 → 로그인. 휴대폰에도 Tailscale 앱을 깔고 같은 계정으로 로그인해요.")}${ok(false, "HTTPS 인증서를 켜 주세요", "Tailscale 관리 화면 → DNS → HTTPS 인증서 켜기. 한 번만 하면 돼요.")}</ul>
      <button type="button" class="btn small">다시 확인</button>`,
    qr: `${toggle(true)}
      <div class="ph-qrbox">${qr()}<div><p class="sub-h" style="margin-top:0">휴대폰 카메라로 찍어 주세요</p>
      <p class="hint">휴대폰에서 Tailscale이 켜져 있어야 열려요.<br>이 그림은 <b class="num">4:52</b> 뒤에 바뀌고, 한 번만 쓸 수 있어요.</p>
      <p class="hint ph-addr">https://my-mac.tail-example.ts.net</p></div></div>
      <p class="sub-h">짝지은 휴대폰</p><p class="hint">아직 없어요.</p>`,
    confirm: `${toggle(true)}
      <div class="ph-confirm" role="alertdialog" aria-labelledby="ph-c-t">
        <p class="sub-h" id="ph-c-t" style="margin-top:0">휴대폰에 이 숫자가 보이나요?</p>
        <p class="ph-code num">482 913</p>
        <p class="hint">같으면 "맞아요"를 눌러 주세요. 다르면 다른 사람이 들어오려는 것일 수 있어요.</p>
        <div class="perm-btns"><button type="button" class="btn primary">맞아요</button><button type="button" class="btn">아니에요</button></div>
      </div>`,
    on: `${toggle(true)}
      <p class="hint">휴대폰 주소: <span class="ph-addr">https://my-mac.tail-example.ts.net</span></p>
      <p class="sub-h">짝지은 휴대폰</p>
      <ul class="channel-list ph-devices">
        <li><div class="ph-dev"><span><b>iPhone</b><small>12월 3일 짝지음, 2분 전 사용</small><small>마지막: 허용함 "사진 14장 지우기"</small></span><button type="button" class="btn small link danger">끊기</button></div></li>
        <li><div class="ph-dev"><span><b>iPad</b><small>11월 28일 짝지음, 5일 전 사용</small><small>30일 동안 안 쓰면 저절로 끊겨요</small></span><button type="button" class="btn small link danger">끊기</button></div></li>
      </ul>
      <div class="share-row"><button type="button" class="btn small">휴대폰 더하기</button><button type="button" class="btn small link danger">모두 끊기</button></div>
      <label class="check"><input type="checkbox" checked> 확인이 필요하면 휴대폰에 알리기 <small>알림에는 "확인 필요 1개"와 이름만 들어가요</small></label>`,
  };
  sec.innerHTML = views[state] || views.off;
  if (state) setTimeout(() => { document.getElementById("open-settings").click(); document.querySelector('.set-tabs [data-tab="phone"]').click(); }, 600);
})();
/* [휴대폰 시안] ?open=p3 → 그 대화 열기, &step=confirm → 위험 권한 "그래도 허용"을 누른 뒤 */
(() => {
  const q = new URLSearchParams(location.search), id = q.get("open");
  if (!id) return;
  setTimeout(() => {
    document.querySelector(`[data-act="open-pane"][data-pane="${id}"]`)?.click();
    if (q.get("step") === "confirm") setTimeout(() => document.querySelector(`.pane[data-id="${id}"] .b-perm.danger [data-act="allow"]`)?.click(), 300);
    setTimeout(() => document.querySelector(".b-perm")?.scrollIntoView({ block: "center" }), 600);
  }, 700);
})();
