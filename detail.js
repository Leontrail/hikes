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

// 지난 산행 램블러 주소 — 핀 번호를 저장한 기기(레옹)에서만 받아와 '다녀온 날'에 붙여요. 주소는 공개 저장소에 없고 Apps Script가 핀을 확인한 뒤에만 줘요
(async () => {
  const rows = document.querySelectorAll("td.visits .visit[data-key]");
  let pin = ""; try { pin = localStorage.getItem("hikes.pin") || ""; } catch (e) {}
  if (!rows.length || !pin) return;
  const CK = "hikes.links.v1"; let c = null;
  try { c = JSON.parse(localStorage.getItem(CK) || "null"); } catch (e) {}
  if (!c || Date.now() - c.t > 864e5) {
    try {
      const api = ((await (await fetch("../../schedule.json", { cache: "no-store" })).json()).form || {}).api;
      if (!api) return;
      const r = await (await fetch(api, { method: "POST", body: JSON.stringify({ action: "links", pin }) })).json();
      if (!r.ok) { if (/핀/.test(r.error || "")) localStorage.removeItem(CK); return; }
      c = { t: Date.now(), links: r.links || {} }; localStorage.setItem(CK, JSON.stringify(c));
    } catch (e) { return; }
  }
  rows.forEach(s => { const u = c.links[s.dataset.key]; if (!u || s.querySelector(".vram")) return;
    const a = document.createElement("a"); a.className = "vram"; a.href = u; a.target = "_blank"; a.rel = "noopener"; a.textContent = "램블러 ›"; s.appendChild(a); });
})();
