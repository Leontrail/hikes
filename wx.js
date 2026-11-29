// 산행 날씨 (목록 페이지와 상세 페이지가 함께 씀)
// - weather.json(기상청: 산악예보 → 단기예보 → 중기예보, GitHub Actions 가 하루 4번 갱신)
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
    storm: cloud(0,-6,"#76838c")+bolt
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

  async function openMeteo(h){
    const url = "https://api.open-meteo.com/v1/forecast?latitude="+h.lat+"&longitude="+h.lon+
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max"+
      "&wind_speed_unit=ms&timezone=Asia%2FSeoul&start_date="+h.date+"&end_date="+h.date;
    const r = await fetch(url); if (!r.ok) throw 0;
    const d = (await r.json()).daily;
    if (!d || d.temperature_2m_max[0] == null) throw 0;
    const [kind, text] = omKind(d.weather_code[0]);
    const snowCm = d.snowfall_sum && d.snowfall_sum[0] != null ? d.snowfall_sum[0] : null;
    const pcp = d.precipitation_sum && d.precipitation_sum[0] != null ? d.precipitation_sum[0] : null;
    return { kind, text, tmin: Math.round(d.temperature_2m_min[0]), tmax: Math.round(d.temperature_2m_max[0]),
             feels: d.apparent_temperature_min && d.apparent_temperature_min[0] != null ? Math.round(d.apparent_temperature_min[0]) : null,
             wind: d.wind_speed_10m_max[0], pop: d.precipitation_probability_max[0],
             pcp: pcp == null ? null : Math.max(0, pcp - (snowCm || 0) * 0.7),   // 눈은 물로 약 0.7배
             sno: snowCm, source: "해외 모델 참고값 (기상청 예보 전)", ref: true };
  }

  let wxAll = null;
  const loadAll = () => wxAll ??= fetch(BASE + "weather.json", {cache:"no-cache"}).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  async function get(h){
    const all = await loadAll();
    const w = (all.hikes || all)[h.dir];
    if (w && w.tmin !== undefined) return Object.assign({}, w);
    if (h.lat) { try { return await openMeteo(h); } catch(e){} }
    return null;
  }

  const css = `
  .wxc{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;align-items:center}
  .wxc .ico svg{width:72px;height:72px;display:block}
  .wxc .sky{font-size:22px;font-weight:800;line-height:1.25}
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
  @media (max-width:640px){ .wxg{grid-template-columns:repeat(3,minmax(0,1fr))} .wxc .ico svg{width:60px;height:60px} .wxc .sky{font-size:20px} }`;

  function card(h, w){
    if (!w) {
      const d = new Date(h.date + "T00:00:00"); d.setDate(d.getDate() - 15);
      return `<p class="wxnote" style="margin:0">아직 예보가 없어요. ${d.getMonth()+1}/${d.getDate()}쯤부터 해외 모델 참고값이, 열흘 전부터 기상청 예보가 나와요.</p>`;
    }
    const cell = (label, val, cls="") => `<div class="${val == null ? "na" : ""}"><b class="${cls}">${val == null ? "—" : val}</b><span class="lb">${label}</span></div>`;
    const temp = w.tmin == null || w.tmax == null ? null : `<span class="lo">${w.tmin}°</span><i>/</i><span class="hi">${w.tmax}°</span>`;
    const rain = rainText(w);
    const miss = [];
    if (w.feels == null) miss.push("체감온도"); if (w.wind == null) miss.push("풍속"); if (!rain) miss.push("강수량");
    return `<div class="wxc">
      <div class="ico">${svg(w.kind)}</div>
      <div><div class="sky">${esc(w.text)}</div>
        <div class="src${w.ref ? " ref" : ""}">${esc(w.source)}${w.base ? " · " + esc(w.base) : ""}${w.note ? " · " + esc(w.note) : ""}</div></div>
      <div class="wxg">
        ${cell("기온 (최저/최고)", temp)}
        ${cell("체감온도 (최저)", w.feels == null ? null : w.feels + "°", w.feels != null && w.feels <= 0 ? "lo" : "")}
        ${cell("풍속 (최대)", w.wind == null ? null : Number(w.wind).toFixed(1) + "m/s")}
        ${cell("강수확률", w.pop == null ? null : w.pop + "%")}
        ${cell(w.sno > 0 ? "적설·강수량" : "강수량", !rain ? null
            : w.sno > 0 ? `${esc(rain.split(" · ")[0].replace("적설 ", ""))}${w.pcp > 0 ? `<small>비 ${esc(mm(w.pcp))}</small>` : ""}`
            : esc(rain.replace(/^강수 /, "")))}
      </div>
      ${miss.length ? `<p class="wxnote">${miss.join("·")}는 ${/중기/.test(w.source) ? "중기예보에 없어요. 산행 3~4일 전 단기예보부터 나와요." : "이 예보에 없어요."}</p>` : ""}
      <p class="wxnote">${w.ref ? "" : "바람·강수확률은 산행시간(08~15시) 중 가장 큰 값, 강수량은 그 시간 동안의 합계예요. "}체감온도는 기온과 바람으로 계산한 값이에요.</p>
    </div>`;
  }

  async function render(id, dir){
    if (!document.getElementById("hjWxCss")) { const st = document.createElement("style"); st.id = "hjWxCss"; st.textContent = css; document.head.appendChild(st); }
    const box = document.getElementById(id); if (!box) return;
    const hikes = await fetch(BASE + "hikes.json", {cache:"no-cache"}).then(r => r.json()).catch(() => []);
    const h = hikes.find(x => x.dir === dir);
    if (!h) { box.innerHTML = '<p class="wxnote" style="margin:0">날씨 정보를 찾지 못했어요.</p>'; return; }
    box.innerHTML = card(h, await get(h));
  }

  window.HikeWx = { svg, omKind, openMeteo, rainText, get, card, render };
})();
