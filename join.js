// 함께하기 신청 창 (목록 페이지와 각 상세 페이지가 함께 씀)
// - schedule.json 의 form.api(구글 Apps Script 웹 앱)로 현황을 읽고 신청을 저장
// - 이름·비밀번호는 [이 기기에서 기억하기]가 켜져 있으면 이 기기에(localStorage) 계속, 꺼져 있으면 탭을 닫기 전까지만(sessionStorage) 기억
// 사용: <script src="../join.js"></script> 후 HikeJoin.open("2026-12-05")
//       저장되면 window 에 "hikejoin:saved" 이벤트 (detail.dates = 최신 현황)
(() => {
  const BASE = new URL(".", document.currentScript.src).href;     // 사이트 맨 위 주소
  const DAYS = ["일","월","화","수","목","금","토"];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const KEY = "hikejoin.cred";
  const rd = st => { try { return JSON.parse(st.getItem(KEY)) || null; } catch(e){ return null; } };
  const remember = () => { const b = document.getElementById("hjRemember"); return b ? b.checked : true; };
  const store = {
    get(){ return rd(localStorage) || rd(sessionStorage) || {}; },
    saved(){ return !!rd(localStorage); },                       // 이 기기에 계속 기억 중인지
    set(c){ try { if (remember()) { localStorage.setItem(KEY, JSON.stringify(c)); sessionStorage.removeItem(KEY); }
                  else { sessionStorage.setItem(KEY, JSON.stringify(c)); localStorage.removeItem(KEY); } } catch(e){} },
    clear(){ try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch(e){} }
  };

  const css = `
  body.hj-noscroll{overflow:hidden}
  .hj-rem{flex-basis:100%;display:flex;align-items:center;gap:6px;font-size:13px;color:#5d6b63;margin-top:2px}
  .hj-rem{flex-wrap:wrap}
  .hj-rem small{font-size:12px;color:#8a948e;flex-basis:100%;padding-left:22px;margin-top:-4px}
  .hj-modal{--ink:#1f2a24;--muted:#5d6b63;--line:#dfe5e0;--bg:#f6f7f4;--card:#fff;--accent:#2f6b4f;
    position:fixed;inset:0;z-index:50;background:rgba(20,30,25,.5);display:flex;align-items:center;justify-content:center;padding:20px;
    font-family:"Pretendard","Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,sans-serif;color:var(--ink);line-height:1.55}
  .hj-modal *{box-sizing:border-box;min-width:0}
  .hj-modal[hidden]{display:none}
  .hj-modal:not([hidden]){animation:hjFade .18s ease-out}
  .hj-modal:not([hidden]) .hj-sheet{animation:hjPop .2s ease-out}
  @keyframes hjFade{from{background:rgba(20,30,25,0)}}
  @keyframes hjPop{from{transform:scale(.94);opacity:0}}
  .hj-sheet{background:var(--bg);border-radius:18px;width:min(640px,100%);max-height:min(860px,92vh);display:flex;flex-direction:column;
    box-shadow:0 20px 60px rgba(0,0,0,.35);overflow:hidden}
  .hj-head{display:flex;align-items:center;justify-content:space-between;padding:16px 20px 8px}
  .hj-head b{font-size:19px}
  .hj-x{flex:none;width:40px;height:40px;margin-right:-8px;border:0;border-radius:50%;background:#e9ece8;font-size:26px;line-height:40px;
    color:var(--ink);cursor:pointer;padding:0;text-align:center;-webkit-tap-highlight-color:transparent}
  .hj-x:hover,.hj-x:active{background:#dbe0da}
  .hj-who{display:flex;gap:8px;padding:6px 20px 0;flex-wrap:wrap;align-items:center}
  .hj-who input{font:inherit;font-size:15px;padding:9px 12px;border:1px solid var(--line);border-radius:10px;background:#fff}
  #hjName{flex:1 1 180px} #hjPw{flex:0 1 130px}
  .hj-who [hidden]{display:none!important}
  .hj-names{flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px;max-height:132px;overflow:auto;padding:2px 0 4px}
  .hj-chip{font:inherit;font-size:14px;font-weight:600;padding:6px 13px;border-radius:999px;border:1.5px solid var(--line);
    background:#fff;color:var(--ink);cursor:pointer;transition:all .12s}
  .hj-chip:hover{border-color:var(--accent)}
  .hj-chip[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
  .hj-chip.new{border-style:dashed;color:#b8621b;font-weight:700}
  .hj-chip.new[aria-pressed="true"]{background:#d9822b;border-color:#d9822b;color:#fff}
  .hj-hint{margin:6px 20px 10px;font-size:12.5px;color:var(--muted)}
  .hj-hint button{border:0;background:none;font:inherit;color:#b8621b;text-decoration:underline;cursor:pointer;padding:0;margin-left:6px}
  .hj-dates{overflow:auto;padding:4px 20px 12px;display:flex;flex-direction:column;gap:10px;flex:1}
  .hj-empty{color:var(--muted);font-size:14px;text-align:center;padding:30px 0}
  .hj-dc{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;transition:border-color .15s,background .15s}
  .hj-dc.on{border-color:var(--accent);background:#f3f9f5}
  .hj-dc.focus{box-shadow:0 0 0 3px #e3f2fc}
  .hj-dh{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}
  .hj-dh b{font-size:16px;color:var(--accent);font-variant-numeric:tabular-nums}
  .hj-dh .dt{font-weight:700} .hj-dh .dt.tbd{font-weight:500;color:var(--muted)}
  .hj-dh small{flex-basis:100%;font-size:12.5px;color:var(--muted)}
  .hj-tg{display:flex;gap:8px;margin:10px 0 8px}
  .hj-t{flex:1;font:inherit;font-size:14px;font-weight:700;padding:9px 6px;border-radius:999px;cursor:pointer;
    border:1.5px solid var(--line);background:#fff;color:var(--ink);transition:all .12s}
  .hj-t.go[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
  .hj-t.car[aria-pressed="true"]{background:#2b6ca3;border-color:#2b6ca3;color:#fff}
  .hj-nm{display:flex;flex-direction:column;gap:2px;font-size:13px;color:var(--muted)}
  .hj-nm b{color:var(--ink)}
  .hj-foot{display:flex;align-items:center;gap:12px;padding:12px 20px 16px;border-top:1px solid var(--line);background:var(--card)}
  .hj-msg{flex:1;font-size:13.5px;color:var(--muted);line-height:1.45}
  .hj-msg.err{color:#c0392b} .hj-msg.ok{color:var(--accent)}
  .hj-btn{font:inherit;font-size:15px;font-weight:700;padding:10px 20px;border-radius:999px;border:0;cursor:pointer;background:#d9822b;color:#fff;white-space:nowrap}
  .hj-btn:hover{background:#b96a1d}
  .hj-btn:disabled{opacity:.5;cursor:default}
  .hj-btn.ghost{background:#fff;color:var(--ink);border:1px solid var(--line)}
  .hj-btn.ghost:hover{border-color:var(--accent);background:#fff}
  #hjToast{position:fixed;left:50%;bottom:28px;transform:translate(-50%,20px);background:#2f6b4f;color:#fff;padding:12px 20px;border-radius:999px;
    font:600 15px/1.4 "Pretendard","Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,sans-serif;
    box-shadow:0 6px 20px rgba(0,0,0,.18);opacity:0;pointer-events:none;transition:.25s;z-index:100;max-width:90vw;text-align:center}
  #hjToast.show{opacity:1;transform:translate(-50%,0)}
  @media (max-width:640px){
    .hj-modal{padding:28px 12px}
    .hj-sheet{max-height:min(78vh,78dvh);border-radius:16px}
    .hj-who{display:grid;grid-template-columns:1fr auto} #hjName,.hj-names,.hj-rem{grid-column:1/-1}
    .hj-head{padding:14px 16px 6px} .hj-who{padding:4px 16px 0} .hj-hint{margin:6px 16px 8px} .hj-dates{padding:4px 16px 12px} .hj-foot{padding:10px 16px 14px}
  }`;
  const html = `
  <div class="hj-modal" id="hjModal" hidden>
    <div class="hj-sheet" role="dialog" aria-modal="true" aria-labelledby="hjTitle">
      <div class="hj-head"><b id="hjTitle">함께하기 등록</b><button type="button" class="hj-x" id="hjClose" aria-label="닫기">×</button></div>
      <div class="hj-who">
        <div class="hj-names" id="hjNames" hidden></div>
        <input id="hjName" placeholder="이름 (실명 또는 닉네임)" maxlength="20" autocomplete="nickname">
        <input id="hjPw" type="password" placeholder="비밀번호 4자리" inputmode="numeric" maxlength="4" autocomplete="off">
        <button type="button" id="hjLoad" class="hj-btn ghost">불러오기</button>
        <label class="hj-rem"><input type="checkbox" id="hjRemember" checked> <span>이 기기에서 이름·비밀번호 기억하기</span><small>(여럿이 쓰는 기기면 꺼 주세요)</small></label>
      </div>
      <p class="hj-hint" id="hjHint"></p>
      <div class="hj-dates" id="hjDates"></div>
      <div class="hj-foot"><span class="hj-msg" id="hjMsg"></span><button type="button" id="hjSave" class="hj-btn">저장하기</button></div>
    </div>
  </div>`;

  let API = "", HIKES = [], dates = null, ready = null, NAMES = [], mode = "";   // mode: 고른 이름 | "new"
  const picks = {};
  let loadedFor = "";                         // 지금 picks 가 누구 것인지 (이름:비밀번호)
  const $ = id => document.getElementById(id);
  const dlabel = iso => { const d = new Date(iso + "T00:00:00"); return `${d.getMonth()+1}/${d.getDate()} (${DAYS[d.getDay()]})`; };
  const msg = (t, kind="") => { const m = $("hjMsg"); m.textContent = t; m.className = "hj-msg " + kind; };
  const cred = () => ({ name: $("hjName").value.replace(/\s+/g," ").trim(), pw: $("hjPw").value.trim() });
  const hint = () => {
    const s = store.get(), c = cred();
    $("hjHint").textContent = NAMES.length
      ? (s.name && s.name === c.name ? `${s.name}님으로 들어와 있어요. ${store.saved() ? "이 기기에서 계속 기억해요." : "브라우저 탭을 닫기 전까지 기억해요."}`
         : mode === "new" ? "처음이면 이름과 비밀번호(숫자 4자리)를 새로 정해 주세요. 다음부터는 위 목록에서 이름을 고르면 돼요."
         : "이름을 고르고 비밀번호 4자리를 넣으면 내 신청을 불러와요. 처음이면 [＋ 처음이에요]를 눌러 주세요.")
      : "처음이면 이름과 비밀번호를 새로 정해 주세요. 다음에 같은 이름·비밀번호로 [불러오기] 하면 고칠 수 있어요.";
  };
  // 이미 등록한 이름은 탭(칩)으로 고르기
  const setNames = (list) => {
    const extra = (dates || []).flatMap(d => d.go.concat(d.car));
    const s = store.get();
    NAMES = [...new Set([...(list || []), ...extra, ...(s.name ? [s.name] : [])])].filter(Boolean).sort((a, b) => a.localeCompare(b, "ko"));
    drawNames();
  };
  function drawNames(){
    const box = $("hjNames");
    box.hidden = !NAMES.length;
    $("hjName").hidden = !!NAMES.length && mode !== "new";
    if (!NAMES.length) return;
    box.innerHTML = NAMES.map(n => `<button type="button" class="hj-chip" data-name="${esc(n)}" aria-pressed="${mode === n}">${esc(n)}</button>`).join("")
      + `<button type="button" class="hj-chip new" data-new="1" aria-pressed="${mode === "new"}">＋ 처음이에요</button>`;
    box.querySelectorAll(".hj-chip").forEach(b => b.onclick = () => pick(b.dataset.new ? "new" : b.dataset.name));
  }
  function pick(m){
    if (m === mode) return;
    mode = m;
    const s = store.get();
    $("hjName").value = m === "new" ? "" : m;
    $("hjPw").value = m !== "new" && s.name === m ? (s.pw || "") : "";
    if (s.name && s.name !== m) store.clear();
    Object.keys(picks).forEach(k => delete picks[k]); loadedFor = "";
    drawNames(); draw(); hint();
    if (m === "new") { msg("새 이름과 비밀번호(숫자 4자리)를 정하고, 갈 날짜에 🙋 참석을 눌러 주세요."); $("hjName").focus(); }
    else if ($("hjPw").value) loadMine();
    else { msg(`${m}님, 비밀번호 4자리를 넣어 주세요.`); $("hjPw").focus(); }
  }

  function init(){
    if (ready) return ready;
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    document.body.insertAdjacentHTML("beforeend", html);
    $("hjClose").onclick = () => close();
    $("hjModal").addEventListener("click", e => { if (e.target.id === "hjModal") close(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("hjModal").hidden) close(); });
    $("hjLoad").onclick = () => loadMine();
    $("hjSave").onclick = save;
    $("hjPw").addEventListener("keydown", e => { if (e.key === "Enter") loadMine(); });
    $("hjPw").addEventListener("input", () => { if (mode && mode !== "new" && /^[0-9]{4}$/.test($("hjPw").value.trim())) loadMine(); });
    return ready = Promise.all([
      (window.jget ? jget(BASE + "schedule.json") : fetch(BASE + "schedule.json", {cache:"no-cache"}).then(r => r.json())).catch(() => ({})),   // 메인에서 받아 둔 파일이면 다시 안 받음
      (window.jget ? jget(BASE + "hikes.json") : fetch(BASE + "hikes.json", {cache:"no-cache"}).then(r => r.json())).catch(() => [])
    ]).then(([s, h]) => {
      const a = String((s.form || {}).api || "").trim();
      API = /^https:\/\/script\.google(usercontent)?\.com\//.test(a) ? a : "";
      HIKES = h;
    });
  }
  const getStatus = () => fetch(API, {cache:"no-store"}).then(r => r.json()).then(j => { if (j.ok) { dates = j.dates; setNames(j.names);
      try { localStorage.setItem("hikes.status", JSON.stringify({t: Date.now(), dates: j.dates, names: j.names})); } catch(e){} } return dates; });
  // 목록 페이지가 받아 둔 현황으로 먼저 그림 (웹 앱 응답이 느려도 창이 바로 채워짐)
  const cached = () => { try { const c = JSON.parse(localStorage.getItem("hikes.status")); return c && Date.now() - c.t < 7 * 864e5 ? c : null; } catch(e){ return null; } };
  const post = body => fetch(API, { method:"POST", body: JSON.stringify(body) }).then(r => r.json());   // text/plain → 사전 요청 없음

  function draw(focus){
    const box = $("hjDates");
    if (!dates) { box.innerHTML = '<p class="hj-empty">일정을 불러오는 중…</p>'; return; }
    if (!dates.length) { box.innerHTML = '<p class="hj-empty">지금 신청할 수 있는 일정이 없어요.</p>'; return; }
    const by = Object.fromEntries(HIKES.map(h => [h.date, h]));
    box.innerHTML = dates.map(x => {
      const h = by[x.date] || {}, p = picks[x.date] || {};
      const name = x.title.split(" · ").slice(1).join(" · ");
      const sub = [h.dist, h.time, h.gain && "상승 " + h.gain].filter(Boolean).join(" · ");
      return `<div class="hj-dc${p.go ? " on" : ""}" data-date="${esc(x.date)}">
        <div class="hj-dh"><b>${dlabel(x.date)}</b><span class="dt${h.name ? "" : " tbd"}">${esc(name)}</span>${sub ? `<small>${esc(sub)}</small>` : ""}</div>
        <div class="hj-tg">
          <button type="button" class="hj-t go" aria-pressed="${!!p.go}">🙋 참석</button>
          <button type="button" class="hj-t car" aria-pressed="${!!p.car}">🚗 차량 지원</button>
        </div>
        <div class="hj-nm">
          <span>🙋 <b>${x.goCount}</b>명${x.go.length ? " · " + x.go.map(esc).join(" · ") : ""}</span>
          <span>🚗 <b>${x.carCount}</b>대${x.car.length ? " · " + x.car.map(esc).join(" · ") : ""}</span>
        </div>
      </div>`;
    }).join("");
    box.querySelectorAll(".hj-dc").forEach(c => {
      const d = c.dataset.date;
      c.querySelectorAll(".hj-t").forEach(b => b.onclick = () => {
        const p = picks[d] = picks[d] || {go:false, car:false};
        if (b.classList.contains("go")) { p.go = !p.go; if (!p.go) p.car = false; }
        else { p.car = !p.car; if (p.car) p.go = true; }            // 차량 지원이면 참석도 함께
        c.querySelector(".go").setAttribute("aria-pressed", p.go);
        c.querySelector(".car").setAttribute("aria-pressed", p.car);
        c.classList.toggle("on", p.go);
      });
    });
    if (focus) { const c = box.querySelector(`[data-date="${focus}"]`); if (c) { c.classList.add("focus"); box.scrollTop = c.offsetTop - box.offsetTop - (box.clientHeight - c.offsetHeight) / 2; } }
  }
  function check(c){
    if (!c.name) {
      if ($("hjName").hidden) { msg("위 목록에서 내 이름을 눌러 주세요. 처음이면 [＋ 처음이에요].", "err"); return false; }
      msg("이름을 적어 주세요.", "err"); $("hjName").focus(); return false;
    }
    if (!/^[0-9]{4}$/.test(c.pw)) { msg("비밀번호는 숫자 4자리예요.", "err"); $("hjPw").focus(); return false; }
    return true;
  }
  async function loadMine(quiet, focus){
    const c = cred(); if (!check(c)) return false;
    if (!quiet) msg("불러오는 중…");
    $("hjLoad").disabled = true;
    try {
      const j = await post({ action:"mine", ...c });
      if (!j.ok) { store.clear(); hint(); msg(j.error, "err"); $("hjPw").select(); return false; }
      Object.keys(picks).forEach(k => delete picks[k]);
      Object.assign(picks, j.picks || {});
      loadedFor = c.name + ":" + c.pw;
      if (!j.isNew) { store.set(c); hint(); }
      draw(focus);
      msg(j.isNew ? "처음 신청하는 이름이에요. 이 비밀번호로 정해져요. 날짜를 골라 저장해 주세요."
                  : `${c.name}님의 신청을 불러왔어요. 바꾼 뒤 [저장하기]를 눌러 주세요.`, "ok");
      return true;
    } catch(e){ msg("연결이 안 돼요. 회사 망처럼 구글이 막힌 곳이면 휴대폰 데이터로 해 주세요.", "err"); return false; }
    finally { $("hjLoad").disabled = false; }
  }
  async function save(){
    const c = cred(); if (!check(c)) return;
    // 다른 사람으로 바꿔 적었는데 불러오기를 안 했으면, 이전 사람 선택이 섞이지 않도록 먼저 확인
    if (loadedFor && loadedFor !== c.name + ":" + c.pw) {
      Object.keys(picks).forEach(k => delete picks[k]); loadedFor = ""; draw();
      return msg("이름이나 비밀번호가 바뀌었어요. [불러오기]를 먼저 눌러 주세요.", "err");
    }
    msg("저장하는 중…"); $("hjSave").disabled = true;
    try {
      const j = await post({ action:"save", ...c, picks });
      if (!j.ok) return msg(j.error, "err");
      dates = j.dates; store.set(c); loadedFor = c.name + ":" + c.pw; mode = c.name; setNames(j.names); hint(); msg("");
      close();
      const n = Object.values(picks).filter(p => p.go).length;
      toast(n ? `저장했어요 ✅ ${n}개 일정에 함께해요!` : "저장했어요. 지금은 신청한 일정이 없어요.");
      window.dispatchEvent(new CustomEvent("hikejoin:saved", { detail: { dates } }));
    } catch(e){ msg("저장하지 못했어요. 잠시 뒤 다시 해 주세요.", "err"); }
    finally { $("hjSave").disabled = false; }
  }
  function toast(t){
    let el = $("hjToast"); if (!el) { el = document.createElement("div"); el.id = "hjToast"; el.setAttribute("role","status"); document.body.appendChild(el); }
    el.textContent = t; el.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), 3000);
  }
  // 닫기: X·바깥 영역·Esc·휴대폰 뒤로가기 모두 같은 페이지에 그대로 남음
  let seq = 0, pushed = false;
  function close(fromPop){
    seq++;                                   // 불러오는 중이던 작업은 무시
    $("hjModal").hidden = true; document.body.classList.remove("hj-noscroll");
    if (pushed && fromPop !== true) { pushed = false; history.back(); } else pushed = false;
  }
  window.addEventListener("popstate", () => { if ($("hjModal") && !$("hjModal").hidden) close(true); else pushed = false; });

  async function open(date){
    await init();
    if (!API) return false;
    $("hjModal").hidden = false; document.body.classList.add("hj-noscroll");
    const my = ++seq;
    if (!pushed) { try { history.pushState({hj:1}, ""); pushed = true; } catch(e){} }
    const s = store.get();
    const rb = $("hjRemember");                        // 기억하기: 이 기기에 저장돼 있거나 처음이면 켜짐
    rb.checked = store.saved() || !rd(sessionStorage);
    rb.onchange = () => { const cur = store.get(); if (cur.name) store.set(cur); hint(); };
    if (s.name && !mode) { mode = s.name; $("hjName").value = s.name; $("hjPw").value = s.pw || ""; }
    if (!dates) { const c = cached(); if (c) { dates = c.dates; setNames(c.names || []); } }
    drawNames(); hint(); msg(dates ? "최신 현황을 확인하는 중…" : "");
    draw(date);
    await getStatus().catch(() => null);
    if (my === seq && $("hjMsg").textContent === "최신 현황을 확인하는 중…") msg("");
    if (my !== seq) return true;                       // 그 사이에 닫았으면 그대로 둠
    if (!dates) { draw(); return msg("연결이 안 돼요. 회사 망처럼 구글이 막힌 곳이면 휴대폰 데이터로 해 주세요.", "err"); }
    hint();
    if (s.name && loadedFor !== s.name + ":" + s.pw) await loadMine(true, date);   // 기억한 이름이면 내 신청을 바로 불러옴
    else {
      draw(date);
      if (!mode) msg(NAMES.length ? "목록에서 내 이름을 눌러 주세요. 처음이면 [＋ 처음이에요]를 눌러 주세요."
                                  : "이름과 비밀번호(숫자 4자리)를 적고, 갈 날짜에 🙋 참석을 눌러 주세요.");
    }
    return true;
  }
  window.HikeJoin = { open, ready: () => init().then(() => !!API) };
})();
