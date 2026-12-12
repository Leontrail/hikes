// 산행 날씨 (목록 페이지와 상세 페이지가 함께 씀)
// - weather.json(기상청: 산악예보 → 단기예보 → 중기예보, cron-job.org 가 매시간 16분에 GitHub Actions 를 깨워 갱신)
// - 그 날짜 기상청 예보가 아직 없으면 Open-Meteo 해외 모델 참고값
// 상세 페이지: <div id="wxCard"></div> 를 두고 HikeWx.render("wxCard", "270228")
(() => {
  const BASE = new URL(".", document.currentScript.src).href;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

  const sun = '<circle cx="24" cy="24" r="8" fill="#f2b632"/><g stroke="#f2b632" stroke-width="3" stroke-linecap="round"><path d="M24 6v5M24 37v5M6 24h5M37 24h5M11.3 11.3l3.5 3.5M33.2 33.2l3.5 3.5M11.3 36.7l3.5-3.5M33.2 14.8l3.5-3.5"/></g>';
  const cloud = (x=0,y=0,c="#9aa6ad") => `<path transform="translate(${x} ${y})" d="M14 34h20a7 7 0 0 0 0-14 10 10 0 0 0-19-2 8 8 0 0 0-1 16z" fill="${c}"/>`;
  const drops = '<g stroke="#2f62a8" stroke-width="2.6" stroke-linecap="round"><path d="M17 38l-2 5M25 38l-2 5M33 38l-2 5"/></g>';
  const flakes = '<g fill="#5b8fd1"><circle cx="16" cy="41" r="2"/><circle cx="24" cy="44" r="2"/><circle cx="32" cy="41" r="2"/></g>';
  const bolt = '<path d="M25 33l-5 8h5l-3 6 8-10h-5l3-4z" fill="#e0a21b"/>';
  const ICON = {
    clear: sun,
    partly: '<g transform="translate(-6 -6) scale(.8)">'+sun+'</g>'+cloud(4,4,"#aab4ba"),
    cloudy: cloud(0,0),
    fog: cloud(0,-4)+'<g stroke="#9aa6ad" stroke-width="2.6" stroke-linecap="round"><path d="M10 38h28M14 43h20"/></g>',
    rain: cloud(0,-4,"#8996a0")+drops,
    snow: cloud(0,-4,"#a7b2ba")+flakes,
    storm: cloud(0,-6,"#76838c")+bolt,
    moon: '<path d="M30 8a16 16 0 1 0 10 28A13 13 0 0 1 30 8z" fill="#8ea6d8"/>',
    moonpartly: '<g transform="translate(-4 -6) scale(.8)"><path d="M30 8a16 16 0 1 0 10 28A13 13 0 0 1 30 8z" fill="#8ea6d8"/></g>'+cloud(4,4,"#aab4ba")
  };
  const svg = k => `<svg viewBox="0 0 48 48" aria-hidden="true">${ICON[k] || ICON.cloudy}</svg>`;
  const omKind = c => c===0?["clear","맑음"]: c<=2?["partly","구름 조금"]: c===3?["cloudy","흐림"]: c<=48?["fog","안개"]:
                      (c>=71&&c<=77)||c===85||c===86?["snow","눈"]: c>=95?["storm","뇌우"]: ["rain","비"];

  // 강수량·적설 문구 (값이 없는 중기예보는 null)
  const mm = v => v < 1 ? "1mm 미만" : `${Math.round(v * 10) / 10}mm`;
  function rainText(w){
    if (w.pcp == null && w.sno == null) return null;
    const out = [];
    if (w.sno > 0) out.push(`적설 ${w.sno < 1 ? "1cm 미만" : Math.round(w.sno * 10) / 10 + "cm"}`);
    if (w.pcp > 0) out.push(`강수 ${mm(w.pcp)}`);
    return out.length ? out.join(" · ") : "강수 0mm";
  }

  // 해외 모델(Open-Meteo): 한 곳의 16일치를 한 번만 받아 두고 날짜만 골라 씀 (같은 산·여러 날짜에 다시 받지 않음)
  //  16일 넘게 남은 날은 예보가 없으니 받지 않음
  const omCache = {};
  const kstDay = () => new Date(new Date().toLocaleString("en-US", {timeZone: "Asia/Seoul"}).replace(/,.*/, ""));
  async function openMeteo(h){
    const ahead = Math.round((new Date(h.date + "T00:00:00") - kstDay()) / 864e5);
    if (!(ahead >= 0 && ahead <= 15)) throw 0;
    const key = (+h.lat).toFixed(3) + "," + (+h.lon).toFixed(3);
    const url = "https://api.open-meteo.com/v1/forecast?latitude="+h.lat+"&longitude="+h.lon+
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max"+
      "&wind_speed_unit=ms&timezone=Asia%2FSeoul&forecast_days=16";
    const d = await (omCache[key] ??= fetch(url).then(r => { if (!r.ok) throw 0; return r.json(); }).then(j => j.daily)
      .catch(e => { delete omCache[key]; throw e; }));
    const k = d && d.time ? d.time.indexOf(h.date) : -1;
    if (k < 0 || d.temperature_2m_max[k] == null) throw 0;
    const [kind, text] = omKind(d.weather_code[k]);
    const snowCm = d.snowfall_sum && d.snowfall_sum[k] != null ? d.snowfall_sum[k] : null;
    const pcp = d.precipitation_sum && d.precipitation_sum[k] != null ? d.precipitation_sum[k] : null;
    return { kind, text, tmin: Math.round(d.temperature_2m_min[k]), tmax: Math.round(d.temperature_2m_max[k]),
             feels: d.apparent_temperature_min && d.apparent_temperature_min[k] != null ? Math.round(d.apparent_temperature_min[k]) : null,
             wind: d.wind_speed_10m_max[k], pop: d.precipitation_probability_max[k],
             pcp: pcp == null ? null : Math.max(0, pcp - (snowCm || 0) * 0.7),   // 눈은 물로 약 0.7배
             sno: snowCm, source: "해외 모델 참고값 (기상청 예보 전)", ref: true };
  }

  let wxAll = null;
  const loadAll = () => wxAll ??= (window.jget ? jget(BASE + "weather.json") : fetch(BASE + "weather.json", {cache:"no-cache"}).then(r => r.ok ? r.json() : {})).catch(() => ({}));
  // 설산 후보의 날짜별 기상청 예보 (오늘~10일 뒤) — weather.json 에 그 날짜가 없을 때만 받음
  let wxDays = null;
  const loadDays = () => wxDays ??= (window.jget ? jget(BASE + "weather_days.json") : fetch(BASE + "weather_days.json", {cache:"no-cache"}).then(r => r.ok ? r.json() : {})).catch(() => ({}));
  async function get(h){
    const all = await loadAll();
    let w = (all.hikes || all)[h.dir];
    if (!(w && w.tmin !== undefined) && /^m-/.test(h.dir || "")) w = ((await loadDays()).hikes || {})[h.dir];
    if (w && w.tmin !== undefined) return Object.assign({checked: all.checked}, w);
    if (h.lat) { try { return await openMeteo(h); } catch(e){} }
    return null;
  }

  const css = `
  ul.gearl{list-style:none;padding:0;margin:10px 0 6px}
  ul.gearl li{position:relative;padding-left:18px;margin:5px 0}
  ul.gearl li::before{content:"-";position:absolute;left:4px;color:var(--muted,#5d6b63)}
  ul.gearl li small{font-size:12.5px;color:var(--muted,#5d6b63)}
  .gearnote{font-size:12.5px;color:var(--muted,#5d6b63);margin:4px 0 0}
  .wxc{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;align-items:center}
  .wxc .ico svg{width:72px;height:72px;display:block}
  .wxc .sky{font-size:22px;font-weight:800;line-height:1.25}
  .wxc .sky .later{font-size:15px;font-weight:700;color:#2f62a8}
  .wxc .when{font-size:12.5px;font-weight:700;color:var(--accent,#2f6b4f);margin-bottom:2px}
  .wxc .src{font-size:12.5px;color:var(--muted,#5d6b63);margin-top:2px}
  .wxc .src.ref{color:#a4471d}
  .wxg{grid-column:1/-1;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:10px}
  .wxg div{background:#f3f6f3;border-radius:12px;padding:9px 6px;text-align:center}
  .wxg b{display:block;font-size:17px;line-height:1.3;font-variant-numeric:tabular-nums}
  .wxg b small{display:block;font-size:12.5px;font-weight:600}
  .wxg .lb{display:block;font-size:12px;color:var(--muted,#5d6b63);margin-top:2px}
  .wxg .lo{color:#2f62a8} .wxg .hi{color:#b4561f} .wxg i{font-style:normal;color:var(--muted,#5d6b63);font-weight:500;font-size:13px}
  .wxg .na b{color:#a9b3ad;font-weight:600}
  .wxnote{grid-column:1/-1;font-size:12.5px;color:var(--muted,#5d6b63);margin:6px 0 0}
  .hr{grid-column:1/-1;margin-top:14px;border-top:1px solid var(--line,#dfe5e0);padding-top:12px}
  .hrh{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin-bottom:6px}
  .hrh b{font-size:15px} .hrh span{font-size:12.5px;color:var(--muted,#5d6b63)}
  .hrh i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin:0 3px 0 8px;border:1px solid var(--line,#dfe5e0)}
  .hrh i.in,.hrs td.in{background:#f2f8f4} .hrh i.after,.hrs td.after{background:#fff}
  .hrs{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--line,#dfe5e0);border-radius:10px}
  .hrs table{border-collapse:collapse;font-size:13px;text-align:center;white-space:nowrap;table-layout:fixed;width:auto!important;margin:0}
  .hrs td,.hrs th{text-align:center!important;box-sizing:border-box;vertical-align:middle;border-bottom:0}
  .hrs th{position:sticky;left:0;z-index:1;background:#f6f7f4;font-weight:600;font-size:12.5px;color:var(--muted,#5d6b63);padding:6px 4px;width:72px;min-width:72px;max-width:72px;border-right:1px solid var(--line,#dfe5e0)}
  .hrs th small{display:block;font-weight:500;font-size:10.5px}
  .hrs td{min-width:58px;width:58px;max-width:58px;padding:6px 0;border-top:1px solid #eef1ee;font-variant-numeric:tabular-nums}
  .hrs tr.tm td{font-weight:600;border-top:0}
  .hrs .hi svg{width:32px;height:32px;display:block;margin:0 auto}
  .hrs td.g{padding:0!important;background:linear-gradient(90deg,#fff 0,#fff var(--ins,0),#f2f8f4 var(--ins,0),#f2f8f4 var(--ine,0),#fff var(--ine,0))}
  .hrs svg.tg{display:block} .hrs svg.tg text{font-size:12px;fill:#1f2a24}
  .hrs svg.wd{width:16px;height:16px;display:block;margin:0 auto 2px}
  .hrs .ww{display:block;font-size:11px;color:var(--muted,#5d6b63)}
  @media (max-width:640px){ .wxg{grid-template-columns:repeat(3,minmax(0,1fr))} .wxc .ico svg{width:60px;height:60px} .wxc .sky{font-size:20px} }`;

  // 예보 기준 시간(발표 시각) · 체크 시간(마지막으로 확인한 시각) · 값을 받은 시각
  function timeInfo(w){
    const base = `예보 기준: ${esc(w.source)}${w.base ? " " + esc(w.base) : ""}${w.note ? " · " + esc(w.note) : ""}`;
    const ck = w.checked || w.got;
    let chk = "";
    if (ck) chk = !w.got || w.got === ck ? `<br>체크 시간: ${esc(ck)}`
      : `<br>체크 시간: ${esc(ck)} · 값 받은 시각: ${esc(w.got)} (최근 체크에서 못 받아 이전 값을 보여줘요)`;
    return base + chk;
  }
  // 정상에 있을 시각의 날씨: hikes.json summit_time("11:00"), 없으면 산행 시작~끝의 가운데 시각
  const hm0 = t => { const m = String(t || "").match(/(\d{1,2}):(\d{2})/); return m ? +m[1] + (+m[2]) / 60 : null; };
  function summitHour(h){
    const s = hm0(h.summit_time); if (s != null) return s;
    const a = hm0(h.hike_start) ?? 8, b = hm0(h.hike_end) ?? 15;
    return Math.floor((a + b) / 2);
  }
  function summit(h, w){
    const rows = (w && w.hours || []).filter(r => r.tmp != null).sort((x, y) => x.h - y.h);
    if (!rows.length) return null;
    const t = summitHour(h);
    let row = null;
    rows.forEach((r, i) => { const nx = rows[i + 1]; if (r.h <= t && (!nx || t < nx.h)) row = r; });
    if (!row || t - row.h > 3) row = rows.reduce((a, r) => Math.abs(r.h - t) < Math.abs(a.h - t) ? r : a);
    if (Math.abs(row.h - t) > 3) return null;                 // 정상 시각 근처 예보가 없음
    // 정상 이후 하산 끝날 때까지 비·눈이 시작되면 알려 줌 (예: 13시부터 비)
    const end = hm0(h.hike_end) ?? 15;
    const wet = rows.find(r => r.h > row.h && r.h <= end && (r.kind === "rain" || r.kind === "snow" || r.kind === "storm"));
    const later = wet && row.kind !== wet.kind ? `${String(wet.h).padStart(2,"0")}시부터 ${wet.kind === "snow" ? "눈" : "비"}` : "";
    return Object.assign({}, w, { later, kind: row.kind, text: row.text, tnow: row.tmp, feels: row.feels, wind: row.wsd,
      pop: row.pop, pcp: row.pcp, sno: row.sno, summitT: t, rowH: row.h });
  }
  const hhmm = t => `${String(Math.floor(t)).padStart(2,"0")}:${String(Math.round((t % 1) * 60)).padStart(2,"0")}`;

  function card(h, w0){
    const w = (w0 && summit(h, w0)) || w0;
    if (!w) {
      const d = new Date(h.date + "T00:00:00"); d.setDate(d.getDate() - 15);
      return `<p class="wxnote" style="margin:0">아직 예보가 없어요. ${d.getMonth()+1}/${d.getDate()}쯤부터 해외 모델 참고값이, 열흘 전부터 기상청 예보가 나와요.</p>`;
    }
    const cell = (label, val, cls="") => `<div class="${val == null ? "na" : ""}"><b class="${cls}">${val == null ? "—" : val}</b><span class="lb">${label}</span></div>`;
    const top = w.summitT != null;
    const temp = top ? (w.tnow == null ? null : `${w.tnow}°`)
      : w.tmin == null || w.tmax == null ? null : `<span class="lo">${w.tmin}°</span><i>/</i><span class="hi">${w.tmax}°</span>`;
    const rain = rainText(w);
    const miss = [];
    if (w.feels == null) miss.push("체감온도"); if (w.wind == null) miss.push("풍속"); if (!rain) miss.push("강수량");
    return `<div class="wxc">
      <div class="ico">${svg(w.kind)}</div>
      <div>${top ? `<div class="when">⛰ 정상 도착(${hhmm(w.summitT)}) 무렵 날씨</div>` : ""}<div class="sky">${esc(w.text)}${w.later ? ` <small class="later">· ${esc(w.later)}</small>` : ""}</div>
        <div class="src${w.ref ? " ref" : ""}">${timeInfo(w)}</div></div>
      <div class="wxg">
        ${cell(top ? `기온 (그날 ${w.tmin ?? "—"}°/${w.tmax ?? "—"}°)` : "기온 (최저/최고)", temp)}
        ${cell(top ? "체감온도" : "체감온도 (최저)", w.feels == null ? null : w.feels + "°", w.feels != null && w.feels <= 0 ? "lo" : "")}
        ${cell(top ? "풍속" : "풍속 (최대)", w.wind == null ? null : Number(w.wind).toFixed(1) + "m/s")}
        ${cell("강수확률", w.pop == null ? null : w.pop + "%")}
        ${cell(w.sno > 0 ? "적설·강수량" : "강수량", !rain ? null
            : w.sno > 0 ? `${esc(rain.split(" · ")[0].replace("적설 ", ""))}${w.pcp > 0 ? `<small>비 ${esc(mm(w.pcp))}</small>` : ""}`
            : esc(rain.replace(/^강수 /, "")))}
      </div>
      ${miss.length ? `<p class="wxnote">${miss.join("·")}는 ${/중기/.test(w.source) ? "중기예보에 없어요. 산행 3~4일 전 단기예보부터 나와요." : "이 예보에 없어요."}</p>` : ""}
      ${w.hours ? hourlyTable(h, w) : ""}
      <p class="wxnote">${w.ref ? "" : top ? `위 값은 정상에 있을 ${hhmm(w.summitT)} 무렵(${String(w.rowH).padStart(2,"0")}시 예보) 기준이에요. 시간대별 변화는 아래 표를 보세요. ` : `바람·강수확률은 산행시간(${h.hike_start ? h.hike_start.slice(0,2) : "08"}~${h.hike_end ? h.hike_end.slice(0,2) : "15"}시) 중 가장 큰 값, 강수량은 그 시간 동안의 합계예요. `}체감온도는 기온과 바람으로 계산한 값이에요.</p>
    </div>`;
  }

  // 해 뜨는·지는 시각 (시, 한국시간) — 날짜·위도·경도로 계산 (오차 몇 분)
  function sunTimes(iso, lat, lon){
    const r = Math.PI / 180, J = Date.parse(iso + "T12:00:00Z") / 864e5 + 2440587.5;
    const n = Math.round(J - 2451545 + 0.0008), Js = n - lon / 360;
    const M = (357.5291 + 0.98560028 * Js) % 360;
    const C = 1.9148 * Math.sin(M * r) + 0.02 * Math.sin(2 * M * r) + 0.0003 * Math.sin(3 * M * r);
    const L = (M + C + 282.9372) % 360;
    const Jt = 2451545 + Js + 0.0053 * Math.sin(M * r) - 0.0069 * Math.sin(2 * L * r);
    const dec = Math.asin(Math.sin(L * r) * Math.sin(23.4397 * r));
    const cw = (Math.sin(-0.833 * r) - Math.sin(lat * r) * Math.sin(dec)) / (Math.cos(lat * r) * Math.cos(dec));
    if (cw < -1 || cw > 1) return null;
    const w = Math.acos(cw) / r / 360, kst = j => (((j - 2440587.5) * 24 + 9) % 24 + 24) % 24;
    return { rise: kst(Jt - w), set: kst(Jt + w) };
  }
  const hmTxt = x => `${String(Math.floor(x)).padStart(2,"0")}:${String(Math.round((x % 1) * 60) % 60).padStart(2,"0")}`;

  // 준비물 (상세 페이지 #gearList): 기본 3가지 + 조건에 따라 추가
  //  최고 기온 10° 이하 → 얇게 여러 겹, 장갑·모자·넥워머 / 눈 예보 또는 영하 → 아이젠·스패츠
  //  비 예보 → 우산·우비·판초우의 / 일출 전·일몰 후 산행 → 헤드랜턴
  //  예보·시간을 모르면 조건을 붙여 모두 보여 줌
  function gear(w, h){
    const ul = document.getElementById("gearList"); if (!ul) return;
    const note = document.getElementById("gearNote");
    h = h || {};
    const li = (t, c) => `<li${c ? ' class="add"' : ""}>${esc(t)}${c ? ` <small>${c}</small>` : ""}</li>`;
    const out = ["편한 신발 (등산화, 트레일 러닝화, 운동화 등)", "간식 및 물, 음료", h.strict ? "하산 후 갈아 입을 옷과 신발" : "하산 후 갈아입을 옷과 신발"].map(t => li(t)), why = [];
    // 날씨
    const hrs = (w && w.hours) || [], temps = hrs.map(r => r.tmp).filter(v => v != null && !isNaN(v));
    const tmax = w && w.tmax != null ? w.tmax : temps.length ? Math.max(...temps) : null;
    const tmin = w && w.tmin != null ? w.tmin : temps.length ? Math.min(...temps) : null;
    const s0 = hm(h.hike_start), e0 = hm(h.hike_end);
    const during = hrs.filter(r => r.h >= Math.floor(s0 ?? 8) - 1 && r.h <= Math.ceil(e0 ?? 15));
    const snow = !!w && (w.kind === "snow" || /눈/.test(w.text || "") || during.some(r => r.sno > 0 || r.kind === "snow"));
    const rain = !!w && (w.kind === "rain" || /비|소나기/.test(w.text || "") || during.some(r => r.pcp > 0 || r.kind === "rain" || r.pop >= 60));
    const known = !!w && (tmax != null || tmin != null);
    if (!known && h.strict) {
      // strict: 조건을 모르면 조건부 준비물은 숨김
    } else if (!known) {
      out.push(li("두꺼운 복장 대신 얇게 여러 겹", "최고 기온 10° 이하일 때"), li("장갑, 모자, 넥워머 등", "최고 기온 10° 이하일 때"),
               li("아이젠, 스패츠", "눈이 오거나 영하일 때"), li("우산, 우비, 판초우의", "비가 올 때"));
    } else {
      if (tmax != null && tmax <= 10) out.push(li("두꺼운 복장 대신 얇게 여러 겹", "최고 기온 10° 이하"), li("장갑, 모자, 넥워머 등", "최고 기온 10° 이하"));
      if (snow || (tmin != null && tmin < 0)) out.push(li("아이젠, 스패츠", snow ? "눈 예보" : "영하 날씨"));
      if (rain) out.push(li("우산, 우비, 판초우의", "비 예보"));
      why.push(`그날 예보 기준 (최고 ${tmax ?? "—"}° · 최저 ${tmin ?? "—"}°${snow ? " · 눈" : ""}${rain ? " · 비" : ""})`);
    }
    // 해 (산행 시작이 일출 전이거나 하산이 일몰 후면 헤드랜턴)
    const sun = h.date && h.lat != null && h.lon != null ? sunTimes(h.date, h.lat, h.lon) : null;
    if (sun && s0 != null && e0 != null) {
      const dark = s0 < sun.rise ? "일출 전 출발" : e0 > sun.set ? "일몰 후 하산" : "";
      if (dark) out.push(li("헤드랜턴", dark));
      why.push(`일출 ${hmTxt(sun.rise)} · 일몰 ${hmTxt(sun.set)}, 산행 ${h.hike_start}~${h.hike_end}`);
    } else if (!h.strict) out.push(li("헤드랜턴", "일출 전이나 일몰 후 산행일 때"));
    ul.innerHTML = out.join("");
    if (note && h.strict && !known) note.textContent = h.date ? "그날 예보가 나오면 날씨에 맞는 준비물을 더해서 보여 줘요." : "일정이 정해지고 예보가 나오면 날씨에 맞는 준비물을 더해서 보여 줘요.";
    else if (note) note.textContent = known ? why.join(" · ") + ". 예보가 바뀌면 준비물도 바뀌어요."
      : (why.length ? why.join(" · ") + ". " : "") + "날씨 예보가 나오면 그날 날씨에 맞는 준비물만 보여 줘요.";
  }

  // 산별 상세 페이지(m/산이름/): hikes.json 에 없는 날짜·산도 h 객체를 직접 넘겨 그림
  async function renderH(id, h){
    if (!document.getElementById("hjWxCss")) { const st = document.createElement("style"); st.id = "hjWxCss"; st.textContent = css; document.head.appendChild(st); }
    const box = document.getElementById(id); if (!box) return;
    if (!h.date) { box.innerHTML = h.strict ? '<p class="wxnote" style="margin:0">일정이 정해지면 그날 날씨가 나와요.</p>'
      : '<p class="wxnote" style="margin:0">날짜가 정해지면 그날 날씨가 나와요. 지금은 아래 기상청 산악예보 링크에서 확인해 주세요.</p>'; gear(null, h); return; }
    const w = await get(h);
    box.innerHTML = card(h, w); gear(w, h);
  }
  async function render(id, dir){
    if (!document.getElementById("hjWxCss")) { const st = document.createElement("style"); st.id = "hjWxCss"; st.textContent = css; document.head.appendChild(st); }
    const box = document.getElementById(id); if (!box) return;
    const hikes = await fetch(BASE + "hikes.json", {cache:"no-cache"}).then(r => r.json()).catch(() => []);
    const h = hikes.find(x => x.dir === dir);
    if (!h) { box.innerHTML = '<p class="wxnote" style="margin:0">날씨 정보를 찾지 못했어요.</p>'; return; }
    box.innerHTML = card(h, await get(h));
  }

  // ---------- 시간대별 표 (기상청 산악예보·단기예보 페이지처럼)
  const hm = t => { const m = String(t || "").match(/(\d{1,2}):(\d{2})/); return m ? +m[1] + (+m[2]) / 60 : null; };
  const windWord = v => v < 4 ? "약" : v < 9 ? "약간 강" : v < 14 ? "강" : "매우 강";
  function hourlyTable(h, w){
    const s0 = hm(h.hike_start), e0 = hm(h.hike_end);
    const from = Math.floor(s0 ?? 8), hikeEnd = e0 ?? 15, to = Math.ceil(hikeEnd) + 3;   // 산행 3시간 전 ~ 하산 후 3시간
    const all = w.hours || [];
    const gaps = all.slice(1).map((r, i) => r.h - all[i].h).sort((a, b) => a - b);
    const step = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 1;        // 1시간 또는 3시간
    const rows = all.filter(r => r.h > from - 3 - step && r.h <= to);         // 산행 3시간 전 시각을 품는 칸부터
    if (rows.length < 2) return "";
    const night = r => r.h < 6 || r.h >= 19;
    const ico = r => svg(night(r) && r.kind === "clear" ? "moon" : night(r) && r.kind === "partly" ? "moonpartly" : r.kind);
    // 기온 꺾은선
    const CW = 58, GH = 78, ts = rows.map(r => r.tmp), lo = Math.min(...ts), hi = Math.max(...ts), span = Math.max(1, hi - lo);
    const Y = t => 22 + (GH - 32) * (1 - (t - lo) / span);
    const pts = rows.map((r, i) => `${i * CW + CW / 2},${Y(r.tmp).toFixed(1)}`).join(" ");
    const graph = `<svg class="tg" width="${rows.length * CW}" height="${GH}" viewBox="0 0 ${rows.length * CW} ${GH}">
      <polyline points="${pts}" fill="none" stroke="#1e8fd5" stroke-width="2"/>
      ${rows.map((r, i) => `<circle cx="${i * CW + CW / 2}" cy="${Y(r.tmp).toFixed(1)}" r="3.2" fill="#1e8fd5"/>
        <text x="${i * CW + CW / 2}" y="${(Y(r.tmp) - 7).toFixed(1)}" text-anchor="middle">${r.tmp}°</text>`).join("")}</svg>`;
    const zone = r => r.h + step > from && r.h < hikeEnd ? "in" : "after";     // 산행 전·하산 후는 같은 연한 색
    const td = (r, html) => `<td class="${zone(r)}">${html}</td>`;
    const line = (label, f) => `<tr><th>${label}</th>${rows.map(r => td(r, f(r))).join("")}</tr>`;
    const dash = v => v == null ? "-" : v;
    const rain = r => r.sno > 0 ? `${r.sno < 1 ? "1cm 미만" : r.sno + "cm"}` : r.pcp > 0 ? (r.pcp < 1 ? "1mm 미만" : r.pcp + "") : r.pcp == null ? "" : "-";
    const arrow = r => r.vec == null ? "" : `<svg class="wd" viewBox="0 0 20 20" style="transform:rotate(${r.vec + 180}deg)"><path d="M10 2l5 14-5-3.5L5 16z" fill="#1f2a24"/></svg>`;
    return `<div class="hr">
      <div class="hrh"><b>시간대별 예보</b><span>${step >= 3 ? "3시간" : "1시간"} 간격 · ${String(rows[0].h).padStart(2,"0")}시 ~ ${String(rows[rows.length-1].h).padStart(2,"0")}시
        <i class="in"></i>산행 <i class="after"></i>산행 전·하산 후</span></div>
      <div class="hrs"><table>
        <tr class="tm"><th>시각</th>${rows.map(r => td(r, String(r.h).padStart(2,"0") + "시")).join("")}</tr>
        ${line("날씨", r => `<span class="hi" title="${esc(r.text)}">${ico(r)}</span>`)}
        <tr class="tr"><th>기온</th><td colspan="${rows.length}" class="g" style="--ins:${Math.max(0, rows.findIndex(r => zone(r) === "in")) * CW}px;--ine:${(Math.max(0, rows.findIndex(r => zone(r) === "in")) + rows.filter(r => zone(r) === "in").length) * CW}px">${graph}</td></tr>
        ${line("체감온도", r => r.feels == null ? "-" : r.feels + "°")}
        ${line(rows.some(r => r.sno > 0) ? "강수·적설<small>(mm·cm)</small>" : "강수량<small>(mm)</small>", rain)}
        ${line("강수확률", r => r.pop == null ? "-" : r.pop + "%")}
        ${line("바람<small>(m/s)</small>", r => r.wsd == null ? "-" : `${arrow(r)}<span class="ww">${windWord(r.wsd)}</span>${r.wsd}`)}
        ${rows.some(r => r.reh != null) ? line("습도", r => r.reh == null ? "-" : r.reh + "%") : ""}
      </table></div>
      <p class="wxnote">${s0 == null ? "산행 시간이 아직 정해지지 않아 08~15시를 산행 시간으로 보고, " : ""}산행 시작 3시간 전부터 하산 후 3시간까지 보여 줘요. 표는 옆으로 밀어서 볼 수 있어요.</p>
    </div>`;
  }

  // 보관해 둔 예보(완료 기록 페이지)를 그대로 그림
  function show(id, h, w){
    if (!document.getElementById("hjWxCss")) { const st = document.createElement("style"); st.id = "hjWxCss"; st.textContent = css; document.head.appendChild(st); }
    const box = document.getElementById(id); if (box) box.innerHTML = w ? card(h, w) : '<p class="wxnote" style="margin:0">이날 받아 둔 예보가 없어요.</p>';
  }
  window.HikeWx = { days: loadDays, svg, omKind, openMeteo, rainText, get, card, render, renderH, summit, gear, show };
})();
