// 상세 페이지 공통: ① 사진 배경의 날짜·산 이름을 스크롤해도 위에 고정 ② 그 날짜를 누르면 일정 바꾸기 창 (메인과 같은 창)
(() => {
  const hero = document.querySelector("header.hero"), hd = document.getElementById("heroDate"), h1 = hero && hero.querySelector("h1");
  if (!hero || !hd || !h1) return;
  const nav = document.querySelector("body > nav");
  const css = document.createElement("style");
  css.textContent = `
    .herobar{position:fixed;left:0;right:0;top:0;z-index:7;height:54px;display:flex;align-items:center;gap:12px;padding:0 16px;color:#fff;
      background:var(--hero,#2f6b4f) center/cover;transform:translateY(-100%);transition:transform .2s;box-shadow:0 2px 8px rgba(0,0,0,.2)}
    .herobar::before{content:"";position:absolute;inset:0;background:rgba(0,0,0,.55)}
    .herobar>*{position:relative}
    .herobar.on{transform:none}
    .herobar b{font-size:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .herobar .hbd{flex:none;font-size:13px;background:rgba(255,255,255,.18);border-radius:999px;padding:4px 10px;cursor:pointer}
    .herobar .hbd:hover,.hero .date.pickable:hover{background:rgba(255,255,255,.32)}
    .hero .date.pickable{cursor:pointer}
    body.hb-on > nav{top:54px}
    .pkframe{position:fixed;inset:0;width:100%;height:100%;border:0;z-index:100;background:rgba(0,0,0,.35)}`;
  document.head.appendChild(css);
  const bar = document.createElement("div"); bar.className = "herobar"; bar.setAttribute("aria-hidden", "true");
  bar.innerHTML = `<span class="hbd"></span><b></b>`;
  bar.querySelector("b").textContent = h1.textContent;
  document.body.appendChild(bar);
  const sync = () => { bar.querySelector(".hbd").textContent = hd.textContent; };
  sync(); new MutationObserver(sync).observe(hd, { childList: true, characterData: true, subtree: true });
  const onScroll = () => { const on = hero.getBoundingClientRect().bottom < 54; bar.classList.toggle("on", on); document.body.classList.toggle("hb-on", on); };
  addEventListener("scroll", onScroll, { passive: true }); onScroll();
  // 날짜 누르면 메인의 일정 창을 이 페이지 위에 띄움 (저장하면 이 페이지에 바로 반영)
  const open = () => {
    const d = window.__DATE || new URLSearchParams(location.search).get("date");
    if (!d) { location.href = "../../"; return; }
    const f = document.createElement("iframe"); f.className = "pkframe"; f.title = "일정 바꾸기";
    f.src = "../../?embed=1#pick=" + d; document.body.appendChild(f);
    const h = e => { if (e.source === f.contentWindow && e.data && e.data.hikes === "pk-closed") { removeEventListener("message", h); f.remove(); if (e.data.changed) location.reload(); } };
    addEventListener("message", h);
  };
  hd.classList.add("pickable"); hd.title = "눌러서 일정 바꾸기 (레옹만)";
  hd.addEventListener("click", open); bar.querySelector(".hbd").addEventListener("click", open);
})();

// 설산 점수 — 계획 상세 페이지 날씨 아래에 (매시간 만드는 snow/snow.json, 자세한 순위는 메인의 '설산' 탭)
(async () => {
  const sec = document.getElementById("weather"), m = location.pathname.match(/\/m\/([^/]+)\/?/);
  if (!sec || !m) return;
  try {
    const j = await (await fetch("../../snow/snow.json", { cache: "no-cache" })).json(), its = j.items || [];
    const r = its.find(x => x.page === m[1]); if (!r) return;
    const n1 = v => v == null ? "-" : Number(v).toFixed(1), md = `${+j.day.slice(5, 7)}/${+j.day.slice(8, 10)}(${j.wk})`;
    const box = document.createElement("div");
    box.style.cssText = "margin:12px 0 0;background:#eef5fd;border:1px solid #cfe0f5;border-radius:12px;padding:10px 14px;font-size:14.5px;line-height:1.6";
    box.innerHTML = `<b style="color:#1f5fae">❄ 설산 점수 ${n1(r.score)}점</b> <span style="color:#5d6b63">· ${md} 09시 기준 · ${r.rank ? `산행 가능한 ${its.filter(x => x.rank).length}곳 중 ${r.rank}위` : `<b style="color:#b3261e">⛔ ${r.ctrl.st.startsWith("산불") ? "산불조심기간" : "지금 " + r.ctrl.st} 중이라 순위에서 빠졌어요</b>`}</span><br>` +
      `<span style="font-size:13.5px;color:#36424a">지금 쌓인 눈 ${n1(r.snow_depth_now_cm)}cm → 예상 ${n1(r.est_depth_day09_cm)}cm (신적설 예보 +${n1(r.fcst_new_snow_to_day09_cm)}cm) · 산행 중 눈 ${r.hike_snow_hours || 0}시간 · 강수확률 ${Math.round(r.hike_max_pop || 0)}%</span> ` +
      `<a href="../../#t=snow" style="font-size:13.5px;font-weight:700;white-space:nowrap">설산 순위 ›</a>`;
    sec.appendChild(box);
  } catch (e) {}
})();
