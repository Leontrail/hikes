// 메인 페이지 오른쪽 탭: 전체 · 설산 · 종주 · 오르GO 함양 · 영남알프스
// 누르면 예정·완료 목록 자리에 그 내용을 메인 페이지가 직접 그려요 (예정·완료와 같은 디자인·스크롤).
// 자료: m/mountains.json(산 목록), snow/snow.json(설산 순위), challenge/<그룹>.json(챌린지) — 매시간 자동 작업이 만들어요.
(() => {
  const tabs = document.querySelector(".calwrap .tabs"), pane = document.getElementById("xpane");
  if (!tabs || !pane) return;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const getJ = u => window.jget ? jget(u) : fetch(u, { cache: "no-cache" }).then(r => r.ok ? r.json() : Promise.reject(r.status));   // 메인과 같은 파일은 한 번만 받음
  const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const addD = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const sat = () => { const t = kst(); return addD(t, (6 - new Date(t + "T00:00:00Z").getUTCDay() + 7) % 7); };
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const hm = d => d ? `${md(d)} ${d.slice(11, 16)}` : "";
  const nextTxt = n => n ? `다음 업데이트 ${n.slice(11, 13)}:36~46` : "";
  const src = (base, s) => !s ? "" : /^(https?:)?\/\//.test(s) ? s : base + s;
  const g1 = v => v == null || v === "" ? "-" : (typeof v === "number" ? (Number.isInteger(v) ? v : v.toFixed(1)) : v);
  // 메인 페이지 카드 틀(index.html 이 만듦)을 받을 때까지 기다림
  const cardApi = () => window.HikeCard ? Promise.resolve(window.HikeCard) : new Promise(r => (window.HikeCardWait ??= []).push(() => r(window.HikeCard)));
  const fail = (u, e) => `<p class="empty">불러오지 못했어요 (${esc(e)}). 잠시 뒤 다시 눌러 주세요.</p>`;

  // ── 설산: 예정 카드와 같은 틀 — 날짜 자리에 설산 순위·점수, 오른쪽에 [일정 추가](0점 넘는 산만) ─────────
  //  이름 아래: 통제·눈 쌓인 양 / 경로+거리~속도(램블러) / 날씨(정한 날 → 없으면 눈 예보 기준일)
  const snowView = async () => {
    const [j, mj, hs] = await Promise.all([getJ("snow/snow.json"), getJ("m/mountains.json").catch(() => ({})), getJ("hikes.json").catch(() => [])]);
    const HC = await cardApi(), G = HC.groups(), first = planOf(hs), wk = j.wk || "";
    (j.items || []).filter(x => Number(x.score) > 0).sort((a, b) => b.score - a.score).forEach((x, i) => x.srk = i + 1);   // 0점 넘으면 점수순 순위
    const byCsv = Object.fromEntries((mj.mountains || []).filter(m => m.csv).map(m => [m.csv, m]));
    const after = []; let seq = 0;
    const info = x => {
      const cc = (byCsv[x.name] || {}).ctrl || {}, cu = cc.url || (cc.from && ((mj.mountains || []).find(m => m.slug === cc.from) || {}).ctrl || {}).url;   // 통제 정보가 없어도 관할 통제 페이지로 직접 확인
      // 통제 근거(사유)와 근거 페이지 링크를 함께 — 사유가 비어 있으면 발표 시각과 '공단 발표 보기'
      const why = x.ctrl && (x.ctrl.why || (x.ctrl.t ? `국립공원공단 발표 (${md(x.ctrl.t.slice(0, 10))} ${x.ctrl.t.slice(11, 16)})` : ""));
      const ctl = x.ctrl ? `<a class="snctl" href="${esc(cu || "https://m.knps.or.kr/main/menuctrl.do?menuNo=20")}" target="_blank" rel="noopener">⛔ <b>${x.ctrl.st === "산불통제" ? "산불조심기간 통제" : x.ctrl.st === "산불조심기간" ? "산불조심기간 (입산통제 가능)" : "지금 " + esc(x.ctrl.st)}</b>${why ? " · " + esc(why) : ""} · <u>근거 보기</u> ↗</a>`
        : cu ? `<a class="snok" href="${esc(cu)}" target="_blank" rel="noopener">✓ 지금 통제 정보 없음 · <u>통제 확인</u> ↗</a>` : "";
      const now = x.obs_ok === "Y" ? (x.depth_src === "누적" ? `지금 <b>약 ${g1(x.snow_depth_now_cm)}cm</b> <span class="w" title="관측 격자 ${g1(x.snow_depth_grid_cm || 0)}cm — 아래쪽 관측소 위주라 정상 눈을 덜 잡아서, 지난 정상 예보의 눈·기온으로 남은 눈을 계산한 값">(정상 추정)</span>` : `지금 <b>${g1(x.snow_depth_now_cm)}cm</b>`) : '<span class="w">적설 관측 없음</span>';
      return [ctl, `<div class="snamt">❄ ${now} · 7일 새 눈 ${g1(x.new_snow_7d_cm)}cm · ${md(j.day)}(${wk}) 09시 예상 <b>${g1(x.est_depth_day09_cm)}cm</b>${x.fcst_new_snow_to_day09_cm ? ` (예보 +${g1(x.fcst_new_snow_to_day09_cm)})` : ""}</div>`];
    };
    const card = x => {
      const m = byCsv[x.name], f = m && (first[m.slug] || [])[0], date = f ? f[0] : j.day, id = "sn" + (++seq);
      const sc = x.score === "" || x.score == null ? "" : Number(x.score) > 0 ? `<span class="snsc${x.ctrl ? " off" : ""}">${x.srk}위 ❄ ${g1(x.score)}점</span>`
        : `<span class="snsc low">❄ ${g1(x.score)}점</span>`;   // 순위 · 눈 · 점수 (0점 이하는 순위 없이 짙은 회색 점수만)   // 산 이름 줄 오른쪽
      const inf = info(x);   // [통제 줄, 눈 줄] — 눈은 이름 아래(상세 링크 칸), 통제는 날씨 아래
      const row = HC.rowHtml(m || null, { date, name: x.name }, { page: m ? `m/${m.slug}/?date=${date}` : "", name: m ? undefined : x.name,
        photo: m ? undefined : x.photo && x.photo.src ? (/^(https?:)?\/\//.test(x.photo.src) ? x.photo.src : "snow/" + x.photo.src) : "",
        right: sc, under: inf[1], foot: inf[0] ? `<div class="snft">${inf[0]}</div>` : "", noctrl: true, nowx: !(m && m.lat != null) });
      if (m && m.lat != null) after.push(() => HC.fillWx(row.id, HC.h2Of(m, { date })));
      // 상단: 오르GO 함양·영남알프스와 같게 — 일정이 있으면 날짜(누르면 바꾸기·빼기) + 함께하기·인원, 없으면 '날짜 미정 · 정하기'(0점 넘는 산만)
      const ph = f && (G.plan || []).find(h => h.date === f[0]), ji = ph ? 700 + seq : 0;
      if (ph) after.push(() => HC.fillCounts(ph, document.getElementById("join" + ji)));
      const top = f ? `<div class="date" data-day="${esc(f[0])}" role="button" title="일정 보기·날짜 수정 (레옹만)">${HC.fmtDate(f[0])}</div>${ph ? HC.joinHtml(ph, ji) : ""}`
        : m && Number(x.score) > 0 ? `<button type="button" class="ynst" data-snowpick="${esc(m.slug)}" title="날짜 정하기 (레옹만)">날짜 정하기</button>`
        : '<span class="ynst">날짜 미정</span>';
      return `<article class="hike v2 sn yn${x.ctrl ? " snoff" : ""}" data-date="${f ? esc(f[0]) : ""}" data-slug="${m ? esc(m.slug) : ""}"><div class="stk"><div class="ctop">${top}</div><div class="cbody" id="${id}">${row.html}</div></div></article>`;
    };
    // 통제 여부와 상관없이 점수순으로 한 줄 정렬 (통제 구간이 있는 산은 카드 배경만 붉게)
    const its = (j.items || []).slice().sort((a, b) => (Number(b.score) || -999) - (Number(a.score) || -999));
    const html = `<div class="xinfo"><b class="xt1">❄ ${md(j.day)}(${wk}) 설산 추천</b>
      <div class="s">예보 ${md(j.fc_base)} ${j.fc_base.slice(11)}시 발표 · 적설 ${hm(j.obs_time)} 분석 · ${hm(j.generated)} 생성 · ${nextTxt(j.next)}</div>
      ${j.note ? `<div class="s">${esc(j.note)}</div>` : ""}</div>
      ${its.map(card).join("")}
      <p class="s">지금 적설 = 관측 격자와 정상 추정(지난 정상 예보의 눈 − 녹은 양 − 다져짐) 중 큰 값 · 점수 = 09시 예상적설 − 녹을 위험(쌓인 눈 이하) + 0.3×7일신적설 − 1.5×산행중 눈시간 − 0.05×강수확률(%)</p>`;
    return { html, done: () => { after.forEach(f => f()); pane.querySelectorAll(".hike.v2.sn .cbody").forEach(HC.tailOf); HC.bindJoin(pane); } };
  };

  // ── 전체 (계획 상세 페이지 목록) ──────────────────────────
  const TAG = { snow: "설산", yeongnam: "영남알프스", hamyang: "오르GO 함양", bulsu: "종주 · 불수사도북" };
  // 산마다 앞으로의 산행 날짜 [[날짜, 확정?], …] (가까운 순)
  // 확정(진한 초록): hikes.json 확정 산행, 또는 후보가 하나뿐이고 이틀 안으로 다가온 날 / 나머지는 예정(주황)
  const planOf = hs => {
    let pk = {}; try { pk = (JSON.parse(localStorage.getItem("hikes.picks.v1")) || {}).picks || {}; } catch (e) {}
    const today = kst(), first = {};
    (Array.isArray(hs) ? hs : []).forEach(h => { const m = /m\/([^/?#]+)\//.exec(h.page || ""); if (m && h.date >= today && !pk[h.date]) (first[m[1]] ??= []).push([h.date, 1]); });
    Object.entries(pk).forEach(([d, p]) => { if (d < today || !p || !p.slug) return; const cs = p.cands && p.cands.length ? p.cands : [{ slug: p.slug }];
      cs.forEach(c => (first[c.slug === "daedunsan-snow" ? "daedunsan" : c.slug] ??= []).push([d, cs.length === 1 && today >= addD(d, -2) ? 1 : 0])); });
    Object.values(first).forEach(a => a.sort());
    return first;
  };
  const dtl = d => { const t = new Date(d + "T00:00:00"); return `${t.getMonth() + 1}/${t.getDate()}(${"일월화수목금토"[t.getDay()]})`; };
  const listView = async () => {
    const [mj, hl, hs] = await Promise.all([getJ("m/mountains.json"), getJ("hike_log.json").catch(() => ({})), getJ("hikes.json").catch(() => [])]);
    const first = planOf(hs);
    const BAC = window.HIKES_BAC || new Set(), logs = hl.hikes || [];
    const items = mj.mountains.map(m => {
      const tags = [m.csv && "snow", m.kind === "yeongnam" && "yeongnam", m.kind === "challenge" && "hamyang", m.kind === "bulsu" && "bulsu"].filter(Boolean);
      const vs = logs.filter(v => (v.peaks || [v.name]).some(p => (m.visit || []).includes(p))).map(v => v.date).sort().reverse();
      const f = (first[m.slug] || [])[0];
      return { m, tags, bac: BAC.has(m.slug), last: vs[0], n: vs.length, d: f && f[0], firm: f && f[1] };
    }).sort((a, b) => (a.d || "~").localeCompare(b.d || "~") || (a.m.short || a.m.name).localeCompare(b.m.short || b.m.name, "ko"));
    const row = x => { const m = x.m;
      return `<li><a class="m" href="m/${m.slug}/?date=${x.d || sat()}"><span class="dt${x.d ? (x.firm ? " firm" : " pre") : ""}">${x.d ? dtl(x.d) : "미정"}</span><b>${esc(m.short || m.name)}</b>
        <span class="tgs">${x.tags.map(t => `<i class="tg ${t}">${TAG[t]}</i>`).join("")}${x.last ? `<i class="tg vd" title="다녀온 날 ${x.n}번">✓ ${x.last.slice(2, 4)}.${+x.last.slice(5, 7)}.${+x.last.slice(8, 10)}</i>` : ""}</span>
        <span class="s">${esc([m.region, m.sub].filter(Boolean).join(" · "))}</span></a>${m.ramblr ? `<a class="rbi" href="${esc(m.ramblr)}" target="_blank" rel="noopener" title="램블러 기록"><img src="m/ramblr.png" alt="램블러"></a>` : ""}</li>`; };
    return `<ul class="mts">${items.map(row).join("")}</ul>`;   // 테마별로는 위 탭(설산·종주·함양·영남)에서 봄
  };

  // ── 코스 카드 탭 (영남알프스 · 오르GO 함양 · 종주): 예정 목록과 같은 카드 ─────────────
  //  앞으로 갈 날이 잡힌 코스 = 예정 목록 카드 그대로(함께하기·참석 인원 연동), 그해 완료한 코스 = 완료 목록 카드 그대로,
  //  날짜가 없는 코스 = 같은 틀에 '날짜 미정 · 정하기'. 정렬: 완료 안 한 것 → 날짜 가까운 순 → 2026년에 처음 다녀온 순
  const YN_APP = /Android/i.test(navigator.userAgent) ? "https://play.google.com/store/apps/details?id=gov.uljugun.yeongnam" : "https://apps.apple.com/kr/app/id1601318426";
  const PIN = '<svg class="ynpin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
  const courseView = async o => {
    const [mj, hl, hs] = await Promise.all([getJ("m/mountains.json"), getJ("hike_log.json").catch(() => ({})), getJ("hikes.json").catch(() => [])]);
    const first = planOf(hs), logs = hl.hikes || [], Y = String(+kst().slice(0, 4) >= 2027 ? +kst().slice(0, 4) : 2027);
    const mts = mj.mountains.filter(m => m.kind === o.kind), skip = o.skip || [];
    // 코스의 산: 상세 페이지의 visit (불수사도북처럼 묶음 이름이면 제목의 산들)
    const peaksOf = m => (m.visit || []).length && !(m.visit.length === 1 && /종주|불수사도북/.test(m.visit[0])) ? m.visit
      : String(m.name || "").replace(/\s*\(.*?\)\s*/g, "").split(/\s*[~+]\s*/).filter(Boolean);
    const past = (Array.isArray(hs) ? hs : []).filter(h => h.date < kst() && h.date.startsWith(Y)).map(h => {
      const sl = (/m\/([^/?#]+)\//.exec(h.page || "") || [])[1], m = mts.find(m => m.slug === sl);
      return { date: h.date, txt: (h.name || "") + " " + ((m && m.name) || "") }; });
    const doneOn = p => [...logs.filter(v => v.date.startsWith(Y) && (v.peaks || [v.name]).includes(p)).map(v => v.date),
      ...past.filter(h => h.txt.includes(p)).map(h => h.date)].sort()[0];
    const went26 = p => logs.filter(v => v.date.startsWith("2026") && (v.peaks || [v.name]).includes(p)).map(v => v.date).sort()[0];
    const items = mts.map(m => {
      const ns = peaksOf(m), cnt = ns.filter(p => !skip.includes(p));
      const ds = cnt.map(doneOn), done = cnt.length && ds.every(Boolean) ? [...ds].sort().pop() : "";
      const f = (first[m.slug] || [])[0], w26 = cnt.map(went26).filter(Boolean).sort()[0] || "9999";
      return { m, ns, ds: Object.fromEntries(cnt.map(p => [p, doneOn(p)])), done, d: f && f[0], firm: f && f[1], w26 };
    }).sort((a, b) => (!!a.done - !!b.done) || (a.done || "").localeCompare(b.done || "")
      || (!a.d - !b.d) || (a.d || "").localeCompare(b.d || "") || a.w26.localeCompare(b.w26));
    const HC = await cardApi(), G = HC.groups();
    const after = []; let seq = 900 + (o.seq || 0);                      // 예정 목록과 id 가 겹치지 않게
    // 다녀온 기록: 산 이름 한 번, 그 뒤 다녀온 날을 오래된 것부터 — 산 순서는 제목 순서
    const mine = x => { const order = String(x.m.short || x.m.name || "").split(/\s*[~+]\s*/);
      const at = p => { const k = order.findIndex(q => q.includes(p) || p.includes(q)); return k < 0 ? 99 : k; };
      return [...x.ns].sort((a, b) => at(a) - at(b)).map(p => { const ds = logs.filter(v => (v.peaks || [v.name]).includes(p)).map(v => v.date).sort();
        return ds.length ? `${esc(p)} ${ds.map(d => `'${d.slice(2, 4)}. ${md(d)}`).join(", ")}` : ""; }).filter(Boolean); };
    const recLine = x => { const my = mine(x); return my.length ? `<div class="ynrec">${PIN}<span>${my.join(" · ")}</span></div>` : ""; };
    const addRec = (root, x) => { if (!root || !x.m.slug) return; const rl = recLine(x); if (!rl) return;
      const c = root.querySelector(`.crs[data-href^="m/${x.m.slug}/"]`) || root.querySelector(".crs"); if (!c || c.querySelector(".ynrec")) return;
      const l1 = c.querySelector(".cin .l1"); if (l1) l1.insertAdjacentHTML("afterend", rl); };
    const card = x => {
      const m = x.m;
      if (x.done) { const h = (G.done || []).find(h => h.date === x.done);
        if (h) { const c = HC.card(h); after.push(() => { HC.fillDoneWx(c.id, h); addRec(document.querySelector(`#xpane .hike.v2.done[data-date="${h.date}"]`), x); }); return c.html; } }
      else if (x.d) { const h = (G.plan || []).find(h => h.date === x.d);
        if (h) { const i = seq++;
          after.push(async () => { const body = document.getElementById("cb" + i); HC.fillCounts(h, document.getElementById("join" + i));
            await HC.fillCard(h, i, G.plan, body); addRec(body, x); });
          return HC.card2(h, i); } }
      const sep = `<span class="psep">${/\+/.test(m.name || "") ? "+" : "~"}</span>`;   // 1일 2산은 +, 이어 걷는 연계·종주는 ~
      const nameHtml = o.kind === "bulsu" ? undefined                     // 종주는 제목 그대로 (산마다 로고는 카드 틀이 붙임)
        : x.ns.map(p => HC.peakIco(m.slug, p) + (x.ds[p] ? `<span class="ok">✓ ${esc(p)}</span>` : esc(p))).join(sep);
      const row = HC.rowHtml(m, { date: "" }, Object.assign({ page: `m/${m.slug}/`, noctrl: true, nowx: true, under: recLine(x) }, nameHtml ? { nameHtml, ico: "" } : {}));
      return `<article class="hike v2 yn" data-date=""><div class="stk">
        <div class="ctop"><button type="button" class="ynst" data-course="${esc(m.slug)}" title="날짜 정하기 (레옹만)">날짜 정하기</button></div>
        <div class="cbody">${row.html}</div></div></article>`;
    };
    const done = () => { after.forEach(f => f()); pane.querySelectorAll(".hike.v2.yn .cbody, .hike.v2.done .cbody").forEach(HC.tailOf); HC.bindJoin(pane); };
    // 종주: 종주별로 묶어서 (여러 날 걸리는 종주는 일차 순서), 코스가 아직 없는 종주는 자리만
    // 종주 제목: 날마다 거리·상승·이동 시간을 더하고 속도는 합계 거리 ÷ 합계 이동 시간
    const num = v => parseFloat(String(v || "").replace(/,/g, "")) || 0;
    const mins = t => (+(String(t || "").match(/(\d+)\s*시간/) || [])[1] || 0) * 60 + (+(String(t || "").match(/(\d+)\s*분/) || [])[1] || 0);
    const sumTxt = xs => { const D = xs.reduce((a, x) => a + num(x.m.dist), 0), G = xs.reduce((a, x) => a + num(x.m.gain), 0), T = xs.reduce((a, x) => a + mins(x.m.move || x.m.time), 0);
      if (!D) return ""; const I = (window.HikeCard && HikeCard.ICO) || {}, u = t => `<span class="u">${t}</span>`;   // 카드 기록과 같은 아이콘
      const cells = [["합계 거리", `${Math.round(D * 10) / 10}${u("km")}`, I.route], ["합계 상승", `${G.toLocaleString()}${u("m")}`, I.mtn],
        T && ["합계 이동 시간", `${Math.floor(T / 60)}${u("h")} ${T % 60}${u("m")}`, I.clock], T && ["평균 속도", `${(D / (T / 60)).toFixed(1)}${u("km/h")}`, I.walk]].filter(Boolean);
      return `<div class="jsum">${cells.map(([k, v, ic]) => `<span title="${k}">${ic || ""}${v}</span>`).join("")}</div>`; };
    const body = o.groups ? o.groups.map(g => {
      const xs = items.filter(x => x.m.series === g.name).sort((a, b) => (a.m.day || 0) - (b.m.day || 0));   // mountains.json series·day
      // 제목 띠: [🏔 이름 · N일] ……… [합계 거리 · 상승 · 이동 · 속도] 한 줄 (휴대폰은 좁으면 합계가 아래 줄로), 설명은 그 아래
      return `<section class="jgrp"><div class="jhead"><div class="jt"><h4 class="jn">🏔 ${esc(g.name)}${xs.length > 1 ? `<span class="jdn">${xs.length}일</span>` : ""}</h4>${sumTxt(xs)}</div>${g.desc ? `<div class="jdesc">${esc(g.desc)}</div>` : ""}</div>
        ${xs.length ? xs.map((x, k) => `${xs.length > 1 ? `<div class="jday">${k + 1}일차</div>` : ""}${card(x)}`).join("")
          : '<div class="jempty">아직 코스가 없어요 · 코스(램블러 기록)를 알려 주면 상세 카드를 만들어요</div>'}</section>`; }).join("")
      : items.map(card).join("");
    return { html: o.head({ doneOn, Y }) + body, done };
  };
  const progHead = (o, c) => { const ps = o.peaks, n = ps.filter(c.doneOn).length;
    return `<div class="xinfo ynhead">${o.medal}
      <b class="xt1">🏔 ${c.Y} ${esc(o.title)} ${n} / ${ps.length}${o.unit || "봉"}</b>
      <div class="bar"><i style="width:${Math.round(n / ps.length * 100)}%"></i></div>
      <div class="s">${ps.map(p => c.doneOn(p) ? `<span class="ok">✓ ${esc(p)} ${md(c.doneOn(p))}</span>` : esc(p)).join(" · ")}</div>
      <div class="s">완료 목록에 ${c.Y}년 산행이 올라오면 자동으로 체크돼요${o.app ? ` · <a href="${o.app}" target="_blank" rel="noopener">완등 인증 앱 ↗</a>` : ""}</div></div>`; };
  const yeongnamView = async () => { const hl = await getJ("hike_log.json").catch(() => ({}));
    return courseView({ kind: "yeongnam", skip: ["재약산"], head: c => progHead({ title: "영남알프스 완등", app: YN_APP,
      peaks: ((hl.challenges || {})["영남알프스"]) || ["영축산", "신불산", "가지산", "운문산", "천황산", "간월산", "고헌산"],
      medal: `<div class="medals">${[["yeongnam_medal", "앞면"], ["yeongnam_medal_back", "뒷면"]].map(([f, l]) =>
        `<div class="medal"><img src="logos/${f}.jpg" alt="2026 고헌산 영남알프스 완등 기념 메달 ${l}" onerror="this.parentNode.remove()"></div>`).join("")}</div>
        <div class="s mcap">2026 영남알프스 완등 기념 메달 · 고헌산 (울주군·한국조폐공사)</div>` }, c) }); };
  // 오르GO 함양: 메달 앞면·뒷면·거치대가 한 장에 든 사진 (가로로 넓게)
  const hamyangView = async () => { const hl = await getJ("hike_log.json").catch(() => ({}));
    return courseView({ kind: "challenge", seq: 50, head: c => progHead({ title: "오르GO 함양 완등", unit: "좌",
      peaks: ((hl.challenges || {})["오르GO 함양"]) || [],
      medal: `<div class="medals"><div class="medal wide"><img src="logos/orgo_medal.jpg" alt="오르GO 함양 15좌 완등 기념 메달 앞면·뒷면·거치대"></div></div>
        <div class="s mcap">오르GO 함양 완등 인증 메달 (함양군)</div>` }, c) }); };
  // 종주: 종주별 묶음 (불수사도북 외에는 코스 등록 전)
  const JONGJU = [
    { name: "불수사도북", desc: "불암산·수락산·사패산·도봉산·북한산 (역방향)" },   // 코스는 m/mountains.json 의 series(종주 이름)·day(일차)로 묶음
    { name: "청광종주" }, { name: "성중종주" }, { name: "대종주" }, { name: "육구종주" }, { name: "화대종주" }];
  const jongjuView = () => courseView({ kind: "bulsu", seq: 80, groups: JONGJU,
    head: () => `<div class="xinfo ynhead"><b class="xt1">🏔 종주</b><div class="s">종주별로 묶어 보여 줘요 · 여러 날 걸리는 종주는 일차 순서대로</div></div>` });

  // ── 탭 전환 ──────────────────────────────────────────
  const VIEW = { list: listView, snow: snowView, jongju: jongjuView, hamyang: hamyangView, yeongnam: yeongnamView };
  let cur = "", busy = false;
  // 달력 접기 (달력이 아직 안 그려졌으면 클래스만)
  const fold = f => { if (window.setCalFold) return setCalFold(f);
    let s = f; if (s == null) try { s = sessionStorage.getItem("hikes.calFold") === "1"; } catch (e) { s = false; }
    const w = document.getElementById("calwrap"); if (w) w.classList.toggle("folded", s); };
  // 탭마다 마지막 스크롤 위치 (다른 탭에 갔다 와도, 새로고침해도 그 자리로)
  const YK = "hikes.xScroll";
  const yx = (() => { try { return JSON.parse(sessionStorage.getItem(YK)) || {}; } catch (e) { return {}; } })();
  const keepY = () => { if (cur && !busy) { yx[cur] = Math.round(scrollY); try { sessionStorage.setItem(YK, JSON.stringify(yx)); } catch (e) {} } };
  let kT = 0; addEventListener("scroll", () => { clearTimeout(kT); kT = setTimeout(keepY, 120); }, { passive: true });
  addEventListener("pagehide", keepY);
  // y: 그리고 나서 갈 위치 (없으면 탭 줄 바로 아래부터 보이게)
  const draw = async (x, y) => {
    busy = true;
    pane.innerHTML = '<p class="empty"><span class="spin"></span> 불러오는 중이에요…</p>';
    try { const v = await VIEW[x](); if (cur === x) { pane.innerHTML = v && v.html != null ? v.html : v; if (v && v.done) v.done(); } } catch (e) { if (cur === x) pane.innerHTML = fail(x, e); }
    if (cur !== x) return;
    const w = document.getElementById("calwrap");
    const hy = window.headY ? headY() : 0;                             // 제목이 위로 넘어가 있었으면 넘어간 채로
    // 전에 보던 자리로 (처음 온 탭이면 목록 맨 위 — 달력·탭 줄 바로 아래). 날씨·사진이 늦게 채워져 높이가 바뀌어도
    // 1초 동안 몇 번 더 맞추고, 그 사이 손가락·휠로 직접 움직이면 멈춤
    const ty = y != null ? Math.max(y, hy) : Math.max(hy, Math.min(scrollY, window.stickTop ? stickTop() : 0));
    let moved = false; const stop = () => { moved = true; };
    ["wheel", "touchstart", "keydown"].forEach(ev => addEventListener(ev, stop, { passive: true, once: true }));
    const fix = () => { if (!moved && cur === x) scrollTo(0, ty); };
    fix(); requestAnimationFrame(fix); setTimeout(fix, 250); setTimeout(fix, 600);
    setTimeout(() => { fix(); busy = false; keepY(); }, 1000);
  };
  // 다른 카드의 설산 점수(#t=snow&m=산)에서 왔으면 그 산 카드로 스크롤하고 잠깐 반짝
  const focusCard = sl => { const c = sl && pane.querySelector(`.hike[data-slug="${sl}"]`); if (!c) return;
    const w = document.getElementById("calwrap"), top = w && w.classList.contains("stick") ? w.getBoundingClientRect().height : 0;
    scrollTo(0, scrollY + c.getBoundingClientRect().top - top - 12);
    c.classList.remove("flash"); void c.offsetWidth; c.classList.add("flash"); };
  let mainTab = "tab-plan";                                              // 뒤로 가기로 돌아갈 예정·완료 탭
  const open = (x, sl) => {
    const b = tabs.querySelector(`.xt[data-x="${x}"]`); if (!b) return;
    const on = tabs.querySelector("#tab-plan.on, #tab-done.on"); if (on) mainTab = on.id;
    keepY(); cur = x; document.body.classList.add("xon"); pane.hidden = false;
    fold(true);                                                        // 오른쪽 탭을 보는 동안 달력은 접어 둠
    tabs.querySelectorAll("button").forEach(e => e.classList.toggle("on", e === b));
    history.replaceState(null, "", location.pathname + location.search + "#t=" + x);
    draw(x, sl ? 0 : yx[x]).then(() => sl && cur === x && requestAnimationFrame(() => focusCard(sl)));
  };
  const close = () => {
    if (!cur) return; keepY(); cur = "";
    document.body.classList.remove("xon"); pane.hidden = true; pane.innerHTML = "";
    fold(null);                                                        // 예정·완료에서 쓰던 접기 상태로
    tabs.querySelectorAll(".xt").forEach(e => e.classList.remove("on"));
    if (/^#t=/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search);
  };
  tabs.querySelectorAll(".xt").forEach(b => b.addEventListener("click", () => open(b.dataset.x)));
  addEventListener("hikes-picks", () => { if (cur && cur !== "list") draw(cur, scrollY); });   // 날짜를 정하거나 바꾸면 지금 탭도 새로
  ["tab-plan", "tab-done"].forEach(id => document.getElementById(id).addEventListener("click", close, true));
  pane.addEventListener("click", e => {
    if (e.target.closest(".hike.v2")) { if (window.HikeCard) HikeCard.cardClick(e); return; }   // 예정 목록과 같은 카드
    // 사진 확대는 갤러리로: 같은 묶음(메달 앞·뒷면, 같은 코스 사진)을 넘겨 볼 수 있게
    const im = e.target.closest(".medal img"); if (im) { const box = im.closest(".medals") || pane;
      const all = [...box.querySelectorAll(".medal img")];
      if (window.HikeGallery) HikeGallery(all.map(x => x.currentSrc || x.src), all.indexOf(im)); return; }
  });
  // 다른 곳의 '#t=…' 링크(설산점수·설산 순위 보기 등)도 이 탭으로
  // 뒤로 가기로 '#t=…' 이 없는 주소로 돌아오면 (예정 카드 설산 점수 → 설산 탭 → 뒤로) 예정·완료 목록으로
  const fromHash = () => { const m = location.hash.match(/^#t=(\w+)(?:&m=([\w-]+))?/); if (!m) { if (cur && !/^#(pick|join)=/.test(location.hash)) document.getElementById(mainTab).click(); return; }
    if (m[1] !== cur) open(m[1], m[2]); else if (m[2]) { history.replaceState(null, "", location.pathname + location.search + "#t=" + cur); focusCard(m[2]); } };
  addEventListener("hashchange", fromHash); fromHash();
})();

// 제목 아래 오른쪽: 페이지 업데이트(마지막 커밋) · 날씨 받아온 시간
(async () => {
  const el = document.getElementById("upd"); if (!el) return;
  const f = d => { const k = new Date(d.getTime() + 9 * 36e5); return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${String(k.getUTCHours()).padStart(2, "0")}:${String(k.getUTCMinutes()).padStart(2, "0")}`; };
  // 날씨 확인 시각은 카드마다 날씨 칸에 나와서 여기엔 사이트 업데이트 시각만
  const c = await fetch("https://api.github.com/repos/leontrail/hikes/commits?per_page=1").then(r => r.ok ? r.json() : null).catch(() => null);
  const cd = c?.[0]?.commit?.committer?.date;
  el.textContent = cd ? "업데이트 " + f(new Date(cd)) : "";
})();
