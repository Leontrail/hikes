// 메인 페이지 오른쪽 탭: 전체 · 설산 · 종주 · 오르GO 함양 · 영남알프스
// 누르면 예정·완료 목록 자리에 그 내용을 메인 페이지가 직접 그려요 (예정·완료와 같은 디자인·스크롤).
// 자료: m/mountains.json(산 목록), snow/snow.json(설산 순위), challenge/<그룹>.json(챌린지) — 매시간 자동 작업이 만들어요.
(() => {
  const tabs = document.querySelector(".calwrap .tabs"), pane = document.getElementById("xpane");
  if (!tabs || !pane) return;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const getJ = u => fetch(u, { cache: "no-cache" }).then(r => r.ok ? r.json() : Promise.reject(r.status));
  const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const addD = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const sat = () => { const t = kst(); return addD(t, (6 - new Date(t + "T00:00:00Z").getUTCDay() + 7) % 7); };
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const hm = d => d ? `${md(d)} ${d.slice(11, 16)}` : "";
  const nextTxt = n => n ? `다음 업데이트 ${n.slice(11, 13)}:36~46` : "";
  const src = (base, s) => !s ? "" : /^(https?:)?\/\//.test(s) ? s : base + s;
  const photo = (base, p, empty) => p && p.src
    ? `<div class="ph"><img src="${esc(src(base, p.src))}" alt="" loading="lazy">${p.credit || p.lic ? `<span>© ${esc([p.credit, p.lic].filter(Boolean).join(" · "))}</span>` : ""}</div>`
    : `<div class="ph none">${empty}</div>`;
  const g1 = v => v == null || v === "" ? "-" : (typeof v === "number" ? (Number.isInteger(v) ? v : v.toFixed(1)) : v);
  // 메인 페이지 카드 틀(index.html 이 만듦)을 받을 때까지 기다림
  const cardApi = () => window.HikeCard ? Promise.resolve(window.HikeCard) : new Promise(r => (window.HikeCardWait ??= []).push(() => r(window.HikeCard)));
  const fail = (u, e) => `<p class="empty">불러오지 못했어요 (${esc(e)}). 잠시 뒤 다시 눌러 주세요.</p>`;

  // ── 설산 ──────────────────────────────────────────────
  const snowView = async () => {
    const [j, mj] = await Promise.all([getJ("snow/snow.json"), getJ("m/mountains.json").catch(() => ({}))]), wk = j.wk || "";
    const MT = Object.fromEntries((mj.mountains || []).map(m => [m.slug, m]));   // 상세 페이지의 램블러 기준 경로·거리
    const card = x => {
      const pg = x.page ? `m/${x.page}/?date=${j.plan || j.day}` : "";   // 상세 페이지는 산행 계획일로 (눈 예보 기준일 말고)
      const warn = [x.melt_hours_to_day09 && `영상 ${x.melt_hours_to_day09}h`, x.rain_mm_to_day09 && `비 ${x.rain_mm_to_day09}mm`].filter(Boolean);
      const tr = x.hike_tmp_min == null ? "-" : `${Math.round(x.hike_tmp_min)}~${Math.round(x.hike_tmp_max)}℃`;
      const links = [pg && `<a class="go" href="${pg}">계획 상세 ›</a>`,
        x.mtId && `<a class="lk" href="https://www.weather.go.kr/w/forecast/life/mountain.do?mtId=${esc(x.mtId)}" target="_blank" rel="noopener">기상청 산악예보 ↗</a>`,
        x.extra_url && `<a class="lk" href="${esc(x.extra_url)}" target="_blank" rel="noopener">${esc(x.extra_label || "바로가기")} ↗</a>`].filter(Boolean);
      const shut = x.ctrl ? `<div class="shut">⛔ <b>${(x.ctrl.st === "산불통제" ? "산불조심기간 통제" : x.ctrl.st === "산불조심기간" ? "산불조심기간 (입산통제 가능)" : "지금 " + esc(x.ctrl.st))}</b> · ${esc(x.ctrl.why)}${x.ctrl.t ? ` (${md(x.ctrl.t)} ${x.ctrl.t.slice(11, 16)})` : ""}</div>` : "";
      return `<div class="xc${x.rank <= 3 ? " top" : ""}${x.ctrl ? " off" : ""}"${pg ? ` data-go="${pg}"` : ""}>${photo("snow/", x.photo, "❄")}<div class="tx">
        <div class="hd"><b>${x.rank ? x.rank + ". " : ""}${pg ? `<a href="${pg}">${esc(x.name)}</a>` : esc(x.name)}${x.obs_ok === "Y" ? "" : ' <small class="w">관측없음</small>'}</b><span class="sc">${g1(x.score)}점</span></div>
        ${shut}<div class="bd">지금 <b>${g1(x.snow_depth_now_cm)}cm</b> · 7일 신적설 ${g1(x.new_snow_7d_cm)}cm<br>
        ${wk}09시 예상 <b>${g1(x.est_depth_day09_cm)}cm</b> (예보 +${g1(x.fcst_new_snow_to_day09_cm)}) ${x.hike_snow_hours ? `<span class="w">산행 중 눈 ${x.hike_snow_hours}h</span>` : "☀ 산행 중 눈 없음"}<br>
        산행기온 ${tr} · 강수확률 ${Math.round(x.hike_max_pop || 0)}%${warn.length ? ` · <span class="w">${warn.join(", ")}</span>` : ""}
        ${(() => { const m = MT[x.page], r = (m && m.sub) || x.route;      // 상세 페이지(램블러 기록) 경로 → 없으면 후보 자료 경로
          const st = m ? [m.dist, m.gain && "↑" + m.gain, m.time].filter(Boolean).join(" · ") : "";
          return r ? `<div class="rt">🥾 ${esc(r)}${st ? ` <small>(${esc(st)})</small>` : ""}</div>` : ""; })()}${links.length ? `<div class="lks">${links.join("")}</div>` : ""}
        ${x.extra_note ? `<div class="s">${esc(x.extra_note)}</div>` : ""}</div></div></div>`;
    };
    // 계획 경로가 통제된 산(대설특보·산불조심기간)을 먼저 점수순(순위 없음), 그 아래 산행 가능한 산을 1위부터
    const its = j.items || [], off = its.filter(x => x.ctrl), on = its.filter(x => !x.ctrl);
    const cards = (off.length ? `<h4 class="grp off">⛔ 계획 경로 통제 (대설특보·산불조심기간) · ${off.length}곳 · 점수순</h4>${off.map(card).join("")}<h4 class="grp">✅ 산행 가능한 곳 · 순위</h4>` : "") + on.map(card).join("");
    return `<div class="xinfo"><b class="xt1">❄ ${md(j.day)}(${wk}) 설산 추천</b>
      <div class="s">예보 ${md(j.fc_base)} ${j.fc_base.slice(11)}시 발표 · 적설 ${hm(j.obs_time)} 분석 · ${hm(j.generated)} 생성 · ${nextTxt(j.next)}</div>
      ${j.note ? `<div class="s">${esc(j.note)}</div>` : ""}</div>${cards}
      <p class="s">점수 = 09시 예상적설 − 녹을 위험(쌓인 눈 이하) + 0.3×7일신적설 − 1.5×산행중 눈시간 − 0.05×강수확률(%)</p>`;
  };

  // ── 챌린지 (종주 · 오르GO 함양 · 영남알프스) ─────────────
  const LEG = `<div class="xinfo legend2"><div class="tiles">
    <div class="tile w0"><div class="ic">☀</div><div class="lb">산행 OK</div><div class="ms">비·눈 소식 없음</div></div>
    <div class="tile w1"><div class="ic">🌥</div><div class="lb">주의</div><div class="ms">눈 또는 강수확률 40%↑</div></div>
    <div class="tile w2"><div class="ic">🌧</div><div class="lb">비</div><div class="ms">산행 자제 권고</div></div>
    <div class="tile wt"><div class="ic">⚡</div><div class="lb">낙뢰</div><div class="ms">산행 자제 권고</div></div></div>
    <div class="s">이번 주 <b>금·토·일</b> 산행시간(08~15시) 기준 · 진한 테두리는 토·일 · 비·눈은 기상청 예보(약 4일), 그 이후와 낙뢰는 Open-Meteo(참고)</div></div>`;
  const chalView = async grp => {
    const j = await getJ(`challenge/${grp}.json`), pct = j.total ? Math.round(j.done_n * 100 / j.total) : 0;
    const cards = (j.courses || []).map(c => {
      const names = c.names.map(n => `<div class="pk"><span class="no">${esc(n.no)}</span>${esc(n.name)}${n.done ? " ✅" : ""}</div>`).join("");
      const head = `<div class="hd2"><b class="cn">${names}</b><div class="s">${c.badge ? `<span class="bg">${esc(c.badge)}</span>` : ""}${esc(c.stat)}</div></div>`;
      if (c.done) return `<div class="xc cc done"><div class="top">${photo("challenge/", c.photo, "⛰")}<div class="tx">${head}<div class="bd">완등 ${esc(c.done)}</div></div></div></div>`;
      const tiles = (c.days || []).map(d => `<div class="tile ${d.cls}${d.we ? " we" : ""}"><div class="dh">${d.wd}<small>${d.md}</small></div>
        <div class="ic">${d.ic}</div><div class="lb">${esc(d.lb)}</div>${d.msg ? `<div class="ms">${esc(d.msg)}</div>` : ""}
        ${d.warn ? '<div class="wr">산행 자제 권고</div>' : ""}${d.src ? `<div class="sr">출처: ${d.src}</div>` : ""}</div>`).join("");
      const rb = (c.ramblr || []).map(r => `<div class="rec"><a class="rb" href="${esc(r.url)}" target="_blank" rel="noopener">🥾 ${esc(r.label)} <b>램블러 ↗</b></a>
        ${r.stat ? `<div class="rs">${esc(r.stat)}</div>` : ""}${r.img ? `<a href="${esc(r.url)}" target="_blank" rel="noopener"><img class="rimg" src="challenge/${esc(r.img)}" alt="경로·고도" loading="lazy"></a>` : ""}
        ${r.notes && r.notes.length ? `<ul class="rn">${r.notes.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}</div>`).join("");
      const more = (c.page ? `<a class="go" href="m/${esc(c.page)}/">${esc(c.page_label)} ›</a>` : "") + rb
        + (c.notes && c.notes.length ? `<div class="s">${esc(c.notes.join(" · "))}</div>` : "");
      return `<div class="xc cc"${c.page ? ` data-go="m/${esc(c.page)}/"` : ""}><div class="top">${photo("challenge/", c.photo, "⛰")}<div class="tx">${head}<div class="tiles">${tiles}</div></div></div>${more ? `<div class="more">${more}</div>` : ""}</div>`;
    }).join("");
    const summ = j.good_sat && j.good_sat.length ? `이번 토요일(${md(j.sat)}) 비·낙뢰 없는 코스: <b>${esc(j.good_sat.join(" / "))}</b>`
      : `이번 토요일(${md(j.sat)})에 비·낙뢰 걱정 없는 코스가 아직 없어요 (또는 예보 전)`;
    return `<div class="xinfo"><b class="xt1">${esc(j.title)}</b>
      <div>🏁 완등 <b>${j.done_n}/${j.total}</b> (${pct}%)</div><div class="prog"><i style="width:${pct}%"></i></div>
      <div>${summ}</div><div class="s">${esc(j.info)}${j.link ? ` · <a href="${esc(j.link[1])}" target="_blank" rel="noopener">${esc(j.link[0])} ↗</a>` : ""}</div>
      <div class="s">🕒 ${hm(j.generated)} 생성 · ${nextTxt(j.next)}</div></div>${LEG}${cards}
      <p class="s">완등 기록: hikes 저장소 scripts/snow/challenges.csv 의 done 칸에 날짜(예: 2027-03-13)를 적으면 ✅로 바뀌어요.</p>`;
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

  // ── 영남알프스: 예정 목록처럼 코스별 카드 (예정 날짜순 → 미정은 2026년 다녀온 순 → 2027년 완료) ──
  const YN_APP = /Android/i.test(navigator.userAgent) ? "https://play.google.com/store/apps/details?id=gov.uljugun.yeongnam" : "https://apps.apple.com/kr/app/id1601318426";
  const YN_SKIP = ["재약산"];                                   // 인증 대상 아님 (천황산과 같이 감)
  const yeongnamView = async () => {
    const [cj, mj, hl, hs] = await Promise.all([getJ("challenge/yeongnam.json"), getJ("m/mountains.json"), getJ("hike_log.json").catch(() => ({})), getJ("hikes.json").catch(() => [])]);
    const first = planOf(hs), logs = hl.hikes || [], Y = String(+kst().slice(0, 4) >= 2027 ? +kst().slice(0, 4) : 2027);
    const mts = mj.mountains.filter(m => m.kind === "yeongnam");
    // 2027년 완료: 완료 기록(hike_log)의 정상 이름으로 자동 확인
    // 완료 탭에 올라간 산행(hikes.json의 지난 날짜 — 이름·상세 페이지로) + 산행 기록(hike_log.json의 정상 이름)
    const past = (Array.isArray(hs) ? hs : []).filter(h => h.date < kst() && h.date.startsWith(Y)).map(h => {
      const s = (/m\/([^/?#]+)\//.exec(h.page || "") || [])[1], m = mts.find(m => m.slug === s);
      return { date: h.date, txt: (h.name || "") + " " + ((m && m.name) || "") }; });
    const doneOn = p => [...logs.filter(v => v.date.startsWith(Y) && (v.peaks || [v.name]).includes(p)).map(v => v.date),
      ...past.filter(h => h.txt.includes(p)).map(h => h.date)].sort()[0];
    const went26 = p => logs.filter(v => v.date.startsWith("2026") && (v.peaks || [v.name]).includes(p)).map(v => v.date).sort()[0];
    const peaks = [...new Set(cj.courses.flatMap(c => c.names.map(n => n.name)))].filter(p => !YN_SKIP.includes(p));
    const doneN = peaks.filter(doneOn).length;
    const items = cj.courses.map(c => {
      const ns = c.names.map(n => n.name), cnt = ns.filter(p => !YN_SKIP.includes(p));
      const m = mts.find(m => ns.some(p => (m.name || "").includes(p))) || {};
      const ds = cnt.map(doneOn), done = ds.every(Boolean) ? ds.sort().pop() : "";
      const f = (first[m.slug] || [])[0];
      const w26 = cnt.map(went26).filter(Boolean).sort()[0] || "9999";
      return { c, m, ns, ds: Object.fromEntries(cnt.map(p => [p, doneOn(p)])), done, d: f && f[0], firm: f && f[1], w26 };
    }).sort((a, b) => (!!a.done - !!b.done) || (a.done || "").localeCompare(b.done || "")
      || (!a.d - !b.d) || (a.d || "").localeCompare(b.d || "") || a.w26.localeCompare(b.w26));
    // 코스 카드: 앞으로 갈 날이 잡힌 코스는 예정 목록 카드 그대로(함께하기·참석 인원 연동),
    //  2027년에 완료한 코스는 완료 목록 카드 그대로, 날짜가 없는 코스만 같은 틀로 따로 그림
    const HC = await cardApi(), G = HC.groups();
    const after = []; let seq = 900;                                    // 예정 목록과 id 가 겹치지 않게 900번부터
    // 내 기록: 코스가 아니라 산마다, 다녀온 날 하나씩 (해가 바뀌면 코스가 달라질 수 있어서) — 오래된 것부터
    const PIN = '<svg class="ynpin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
    const recLine = x => { const my = mine26(x); return my.length ? `<div class="ynrec">${PIN}<span>${my.join(" · ")}</span></div>` : ""; };
    // 예정·완료 카드에도 산 이름 바로 아래(상세 페이지 링크 칸 안)에 다녀온 기록
    const addRec = (root, x) => { if (!root || !x.m.slug) return; const rl = recLine(x); if (!rl) return;
      const c = root.querySelector(`.crs[data-href^="m/${x.m.slug}/"]`) || root.querySelector(".crs"); if (!c || c.querySelector(".ynrec")) return;
      const l1 = c.querySelector(".cin .l1"); if (l1) l1.insertAdjacentHTML("afterend", rl); };
    //  산 이름은 한 번만, 그 뒤에 다녀온 날을 오래된 것부터 — 산 순서는 제목(상세 페이지 이름) 순서
    const mine26 = x => { const order = String(x.m.short || x.m.name || "").split(/\s*[~+]\s*/);
      const at = p => { const k = order.findIndex(o => o.includes(p) || p.includes(o)); return k < 0 ? 99 : k; };
      return [...x.ns].sort((a, b) => at(a) - at(b)).map(p => { const ds = logs.filter(v => (v.peaks || [v.name]).includes(p)).map(v => v.date).sort();
        return ds.length ? `${esc(p)} ${ds.map(d => `'${d.slice(2, 4)}. ${md(d)}`).join(", ")}` : ""; }).filter(Boolean); };
    const card = x => card0(x);
    const card0 = x => {
      const m = x.m;
      if (x.done) { const h = (G.done || []).find(h => h.date === x.done);
        if (h) { const c = HC.card(h); after.push(() => { HC.fillDoneWx(c.id, h); addRec(document.querySelector(`#xpane .hike.v2.done[data-date="${h.date}"]`), x); }); return c.html; } }
      else if (x.d) { const h = (G.plan || []).find(h => h.date === x.d);
        if (h) { const i = seq++;
          after.push(async () => { const body = document.getElementById("cb" + i); HC.fillCounts(h, document.getElementById("join" + i));
            await HC.fillCard(h, i, G.plan, body); addRec(body, x); });
          return HC.card2(h, i); } }
      // 날짜 미정
      const sep = `<span class="psep">${/\+/.test(m.name || "") ? "+" : "~"}</span>`;               // 1일 2산(따로 두 번 오름)은 +, 이어 걷는 연계 산행은 ~
      const nameHtml = x.ns.map(p => HC.peakIco(m.slug, p) + (x.ds[p] ? `<span class="ok">✓ ${esc(p)}</span>` : esc(p))).join(sep);   // 산마다 로고
      const row = HC.rowHtml(m.slug ? m : null, { date: "" }, { page: m.slug ? `m/${m.slug}/` : "", nameHtml, ico: "", noctrl: true, nowx: true,
        under: recLine(x) });
      return `<article class="hike v2 yn" data-date=""><div class="stk">
        <div class="ctop">${m.slug ? `<button type="button" class="ynst" data-course="${esc(m.slug)}" title="날짜 정하기 (레옹만)">날짜 미정 <small>· 정하기</small></button>` : '<span class="ynst">날짜 미정</span>'}</div>
        <div class="cbody">${row.html}</div></div></article>`;
    };
    const done = () => { after.forEach(f => f()); pane.querySelectorAll(".hike.v2.yn .cbody, .hike.v2.done .cbody").forEach(HC.tailOf); HC.bindJoin(pane); };
    return { html: `<div class="xinfo ynhead">
        <div class="medals">${[["yeongnam_medal", "앞면"], ["yeongnam_medal_back", "뒷면"]].map(([f, l]) =>
          `<div class="medal"><img src="logos/${f}.jpg" alt="2026 고헌산 영남알프스 완등 기념 메달 ${l}" onerror="this.parentNode.remove()"></div>`).join("")}</div>
        <div class="s mcap">2026 영남알프스 완등 기념 메달 · 고헌산 (울주군·한국조폐공사)</div>
        <b class="xt1">🏔 ${Y} 영남알프스 완등 ${doneN} / ${peaks.length}봉</b>
        <div class="bar"><i style="width:${Math.round(doneN / peaks.length * 100)}%"></i></div>
        <div class="s">${peaks.map(p => doneOn(p) ? `<span class="ok">✓ ${esc(p)} ${md(doneOn(p))}</span>` : esc(p)).join(" · ")}</div>
        <div class="s">완료 목록에 ${Y}년 산행이 올라오면 자동으로 체크돼요 · <a href="${YN_APP}" target="_blank" rel="noopener">완등 인증 앱 ↗</a></div>
      </div>${items.map(card).join("")}`, done };
  };

  // ── 탭 전환 ──────────────────────────────────────────
  const VIEW = { list: listView, snow: snowView, jongju: () => chalView("bulsu"), hamyang: () => chalView("hamyang"), yeongnam: yeongnamView };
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
    if (y != null) scrollTo(0, Math.max(y, hy)); else scrollTo(0, Math.max(hy, Math.min(scrollY, window.stickTop ? stickTop() : 0)));
    requestAnimationFrame(() => { busy = false; keepY(); });
  };
  const open = x => {
    const b = tabs.querySelector(`.xt[data-x="${x}"]`); if (!b) return;
    keepY(); cur = x; document.body.classList.add("xon"); pane.hidden = false;
    fold(true);                                                        // 오른쪽 탭을 보는 동안 달력은 접어 둠
    tabs.querySelectorAll("button").forEach(e => e.classList.toggle("on", e === b));
    history.replaceState(null, "", location.pathname + location.search + "#t=" + x);
    draw(x, yx[x]);
  };
  const close = () => {
    if (!cur) return; keepY(); cur = "";
    document.body.classList.remove("xon"); pane.hidden = true; pane.innerHTML = "";
    fold(null);                                                        // 예정·완료에서 쓰던 접기 상태로
    tabs.querySelectorAll(".xt").forEach(e => e.classList.remove("on"));
    if (/^#t=/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search);
  };
  tabs.querySelectorAll(".xt").forEach(b => b.addEventListener("click", () => open(b.dataset.x)));
  addEventListener("hikes-picks", () => { if (cur === "yeongnam") draw(cur, scrollY); });   // 날짜를 정하거나 바꾸면 영남알프스 탭도 새로
  ["tab-plan", "tab-done"].forEach(id => document.getElementById(id).addEventListener("click", close, true));
  pane.addEventListener("click", e => {
    if (e.target.closest(".hike.v2")) { if (window.HikeCard) HikeCard.cardClick(e); return; }   // 예정 목록과 같은 카드
    // 사진 확대는 갤러리로: 같은 묶음(메달 앞·뒷면, 같은 코스 사진)을 넘겨 볼 수 있게
    const im = e.target.closest(".ph img, .medal img"); if (im) { const box = im.closest(".medals, .xc, .yn") || pane;
      const all = [...box.querySelectorAll(im.closest(".medal") ? ".medal img" : ".ph img")];
      if (window.HikeGallery) HikeGallery(all.map(x => x.currentSrc || x.src), all.indexOf(im)); return; }
    // 카드 아무 곳이나 누르면 상세 페이지로 (예정·완료 카드처럼). 카드 안의 다른 링크·사진은 제 할 일
    const c = e.target.closest(".xc[data-go]"); if (c && !e.target.closest("a,button")) location.href = c.dataset.go;
  });
  // 다른 곳의 '#t=…' 링크(설산점수·설산 순위 보기 등)도 이 탭으로
  const fromHash = () => { const m = location.hash.match(/^#t=(\w+)/); if (m && m[1] !== cur) open(m[1]); };
  addEventListener("hashchange", fromHash); fromHash();
})();

// 제목 아래 오른쪽: 페이지 업데이트(마지막 커밋) · 날씨 받아온 시간
(async () => {
  const el = document.getElementById("upd"); if (!el) return;
  const f = d => { const k = new Date(d.getTime() + 9 * 36e5); return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${String(k.getUTCHours()).padStart(2, "0")}:${String(k.getUTCMinutes()).padStart(2, "0")}`; };
  const [c, w] = await Promise.allSettled([
    fetch("https://api.github.com/repos/leontrail/hikes/commits?per_page=1").then(r => r.ok ? r.json() : null),
    fetch("weather.json", { cache: "no-store" }).then(r => r.ok ? r.json() : null)]);
  const out = [];
  const cd = c.value?.[0]?.commit?.committer?.date;
  if (cd) out.push("업데이트 " + f(new Date(cd)));
  const g = w.value?.generated;   // "YYYY-MM-DD HH:MM" (KST)
  if (g) out.push("날씨 " + g.slice(5).replace("-", "/").replace(/^0/, "").replace(/\/0/, "/"));
  el.textContent = out.join(" · ");
})();
