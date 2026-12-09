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

// (지난 산행 램블러 링크는 12/9 요청으로 잠시 뺐어요 — 다시 쓰려면 git 기록의 detail.js 참고)

// 설산 점수 — 계획 상세 페이지 날씨 아래에 (설산 추천 페이지가 매시간 만드는 snow/snow_latest.csv)
(async () => {
  const sec = document.getElementById("weather"), m = location.pathname.match(/\/m\/([^/]+)\/?/);
  if (!sec || !m) return;
  const EXTRA = { "y-sangun-gaji-unmun": "가지산", "bulsu-bukdosa": "북한산" };
  try {
    const [csv, mts] = await Promise.all([fetch("../../snow/snow_latest.csv", { cache: "no-cache" }).then(r => r.ok ? r.text() : ""),
                                          fetch("../mountains.json").then(r => r.json()).catch(() => ({}))]);
    const mt = (mts.mountains || []).find(x => x.slug === m[1]); const name = (mt && mt.csv) || EXTRA[m[1]]; if (!name || !csv) return;
    const lines = csv.replace(/^﻿/, "").trim().split(/\r?\n/), hd = lines[0].split(",");
    const rows = lines.slice(1).map(l => { const out = [], re = /("([^"]|"")*"|[^,]*)(,|$)/g; let x; while ((x = re.exec(l)) && x.index < l.length) { out.push(x[1].replace(/^"|"$/g, "").replace(/""/g, '"')); if (!x[3]) break; } return Object.fromEntries(hd.map((k, j) => [k, out[j]])); });
    const ranked = rows.filter(r => r.score !== "" && r.score != null).sort((a, b) => b.score - a.score);
    const i = ranked.findIndex(r => r.name === name); if (i < 0) return;
    const r = ranked[i], dep = r.est_depth_day09_cm, n1 = v => v === "" || v == null ? "-" : Number(v).toFixed(1);
    const box = document.createElement("div"); box.className = "snowsc";
    box.style.cssText = "margin:12px 0 0;background:#eef5fd;border:1px solid #cfe0f5;border-radius:12px;padding:10px 14px;font-size:14.5px;line-height:1.6";
    box.innerHTML = `<b style="color:#1f5fae">❄ 설산 점수 ${Number(r.score).toFixed(1)}점</b> <span style="color:#5d6b63">· ${r.target_day.replace(/^\d{4}-(\d\d)-(\d\d)/, (_, a, b) => `${+a}/${+b}`)} 09시 기준 · ${ranked.length}곳 중 ${i + 1}위</span><br>` +
      `<span style="font-size:13.5px;color:#36424a">지금 쌓인 눈 ${n1(r.snow_depth_now_cm)}cm → 예상 ${n1(dep)}cm (신적설 예보 +${n1(r.fcst_new_snow_to_day09_cm)}cm) · 산행 중 눈 ${r.hike_snow_hours || 0}시간 · 강수확률 ${r.hike_max_pop || 0}%</span> ` +
      `<a href="../../snow/" style="font-size:13.5px;font-weight:700;white-space:nowrap">설산 추천 ›</a>`;
    sec.appendChild(box);
  } catch (e) {}
})();
