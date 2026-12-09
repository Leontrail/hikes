#!/usr/bin/env python3
"""
완등 챌린지(오르GO 함양 15좌, 영남알프스 7봉, 종주 불수사도북) 날씨 점검 → challenge/<그룹>.json
(화면은 메인 페이지의 종주·오르GO 함양·영남알프스 탭이 그림)

- 각 산의 산행시간(08~15시) 비·눈·낙뢰 예보를 날짜별로 점검해 경고 표시
  · 비/눈: 기상청 산악예보(지점 있는 산) 또는 단기예보(5km 격자) — 약 4일
  · 낙뢰 : Open-Meteo 날씨코드 95/96/99(뇌우) — 7일 (기상청 단기예보에는 낙뢰 항목이 없음)
  · 기상청 예보가 없는 5~7일째는 Open-Meteo 강수 예보로 '참고' 표시
- 완등 기록: challenges.csv 의 done 칸에 날짜(예: 2027-03-13)를 적으면 완등으로 표시

사용: python scripts/snow/challenge_report.py --csv scripts/snow/challenges.csv --report-dir challenge
"""
import argparse, csv, html as H, json, os, re
from datetime import datetime, timedelta

import requests

import snow_report as S

KST = S.KST
GROUPS = {
    "hamyang": {"title": "오르GO 함양 15좌", 
                "info": "함양군 해발 1,000m 이상 15개 명산 완등 인증 (2025·2026년 기준 목록, 2027년 공지 확인 필요)",
                "link": ("오르GO 함양 안내", "https://www.hygn.go.kr/06421/06422.web"),
                "region": ("함양", "지리산", "덕유산", "산청", "거창")},
    "yeongnam": {"title": "영남알프스 7봉", 
                 "info": "영남알프스 완등 인증 (2025·2026년 7봉 기준, 2027년 대상·기간은 공지 확인 필요)",
                 "link": None,
                 "region": ("울산", "울주", "밀양", "양산", "청도", "영남알프스", "언양", "통도사", "표충사", "석남사")},
    "bulsu": {"title": "불수사도북 종주 5산", 
              "info": "종주 챌린지 — 불암산·수락산·사패산·도봉산·북한산 다섯 산을 역방향으로 이틀에 나눠 가요 (1일차 북도사, 2일차 수불)",
              "link": None,
              "region": ("북한산", "도봉산", "수락산", "불암산", "사패산", "서울", "의정부", "남양주")},
}
WD = "월화수목금토일"
THUNDER = (95, 96, 99)


def open_meteo(rows):
    """여러 산을 한 번에 조회 → {name: {date: {"thunder":h, "pop":%, "mm":x}}} (산행시간 08~15시)."""
    out = {r["name"]: {} for r in rows}
    try:
        r = requests.get("https://api.open-meteo.com/v1/forecast", timeout=30, params={
            "latitude": ",".join(x["lat"] for x in rows), "longitude": ",".join(x["lon"] for x in rows),
            "hourly": "weather_code,precipitation,precipitation_probability",
            "timezone": "Asia/Seoul", "forecast_days": 10})
        data = r.json()
        if isinstance(data, dict):
            data = [data]
        for row, d in zip(rows, data):
            h = d.get("hourly") or {}
            for t, wc, mm, pop in zip(h.get("time", []), h.get("weather_code", []),
                                      h.get("precipitation", []), h.get("precipitation_probability", [])):
                dt = datetime.fromisoformat(t)
                if not 8 <= dt.hour <= 15:
                    continue
                day = out[row["name"]].setdefault(dt.date(), {"thunder": 0, "pop": 0, "mm": 0.0})
                day["thunder"] += 1 if (wc or 0) in THUNDER else 0
                day["pop"] = max(day["pop"], pop or 0)
                day["mm"] += mm or 0
    except Exception as e:
        S.log(f"Open-Meteo 조회 실패: {e}")
    return out


def kma_days(ser):
    """기상청 예보 → {date: {"rain_h", "snow_h", "pop", "mm"}} (산행시간 08~15시, 시간 가중)."""
    pcp, sno, pop = ser.get("PCP", {}), ser.get("SNO", {}), ser.get("POP", {})
    times = sorted(set(pcp) | set(sno) | set(pop))
    out = {}
    for i, t in enumerate(times):
        if not 8 <= t.hour <= 15:
            continue
        w = min(3, max(1, int((t - times[i - 1]).total_seconds() // 3600))) if i else 1
        d = out.setdefault(t.date(), {"rain_h": 0, "snow_h": 0, "pop": 0, "mm": 0.0})
        mm = S.pcp_to_mm(pcp.get(t)) if pcp.get(t) is not None else 0
        sn = S.sno_to_cm(sno.get(t), w) if sno.get(t) is not None else 0
        if mm and mm > 0:
            d["rain_h"] += w
            d["mm"] += mm
        if sn and sn > 0:
            d["snow_h"] += w
        d["pop"] = max(d["pop"], S.num(pop.get(t)) or 0)
    return out


def judge(k, o, ksrc=""):
    """하루 판정 → (아이콘, 등급, 설명). 등급: 0 좋음, 1 주의, 2 경고."""
    msgs, level = [], 0
    if not k and not o:
        return "❔", -1, "예보 전", ""
    if o and o["thunder"]:
        msgs.append(f"⚡ 낙뢰 가능 {o['thunder']}시간")
        level = 2
    if k:
        if k["rain_h"]:
            msgs.append(f"비 {k['rain_h']}시간·{k['mm']:.0f}mm")
            level = 2
        if k["snow_h"]:
            msgs.append(f"눈 {k['snow_h']}시간")
            level = max(level, 1)
        if not k["rain_h"] and k["pop"] >= 40:
            msgs.append(f"강수확률 {k['pop']:.0f}%")
            level = max(level, 1)
    elif o:                                    # 기상청 예보 범위 밖 → Open-Meteo 참고
        if o["pop"] >= 60 or o["mm"] >= 1:
            msgs.append(f"비 가능(참고) {o['pop']:.0f}%")
            level = max(level, 2 if o["mm"] >= 3 else 1)
        elif o["pop"] >= 40:
            msgs.append(f"강수확률(참고) {o['pop']:.0f}%")
            level = max(level, 1)
    icon = "⚡" if (o and o["thunder"]) else ("🌧" if level == 2 else ("🌥" if level == 1 else "☀"))
    base = "비 소식 없음" if k else "비 소식 없음(참고 예보)"
    # 출처: 비·눈은 기상청(없으면 Open-Meteo 참고), 낙뢰는 항상 Open-Meteo
    rain = ksrc if k else ("Open-Meteo(참고)" if o else "")
    return icon, level, " · ".join(msgs) or base, src_text([rain], bool(o))


def target_days(now):
    """이번 주 토요일(토 15시 이후면 다음 주) + 일요일."""
    d = now.date()
    sat = d + timedelta(days=(5 - d.weekday()) % 7)
    if sat == d and now.hour >= 15:
        sat += timedelta(days=7)
    return sat, sat + timedelta(days=1)


def mountain_days(r, key, now, om):
    """산 하나의 날짜별 판정 {date: (icon, level, msg)}."""
    mnum = r["mountainNum"].strip()
    if mnum:
        ser = S.mountain_fcst(mnum, now, key)
        label = H.escape(f'기상청 산악예보({(r.get("fc_point") or "").strip() or r["name"].split("(")[0]} 지점)')
        mt = (r.get("mtId") or "").strip()
        ksrc = (f'<a href="https://www.weather.go.kr/w/forecast/life/mountain.do?mtId={H.escape(mt)}" '
                f'target="_blank" rel="noopener">{label} ›</a>') if mt else label
    else:
        nx, ny = S.latlon_to_grid(float(r["lat"]), float(r["lon"]))
        ser = S.vilage_fcst(nx, ny, now, key)
        ksrc = "기상청 단기예보(5km 격자)"
    kd = kma_days(ser) if ser else {}
    days = [now.date() + timedelta(days=i) for i in range(10)]
    return {d: judge(kd.get(d), om.get(d), ksrc) for d in days}


def src_text(rains, thunder=True):
    """출처 문구: '비·눈: … · 낙뢰: Open-Meteo'."""
    rains = [x for x in rains if x]
    out = []
    if rains:
        out.append("비·눈: " + ", ".join(rains))
    if thunder:
        out.append("낙뢰: Open-Meteo")
    return " · ".join(out)


def merge(parts):
    """같은 날 여러 산 판정 → 코스 판정 (가장 나쁜 쪽 기준)."""
    lvl = max(p[1] for _, p in parts)
    if lvl < 0:
        return parts[0][1]
    if len({p[3] for _, p in parts}) <= 1:
        src = parts[0][1][3]
    else:                                            # 산마다 비·눈 출처가 다르면 산 이름과 함께
        rains = [f"{H.escape(n)} {p[3].split('비·눈: ')[1].split(' · 낙뢰')[0]}" for n, p in parts if "비·눈: " in p[3]]
        src = src_text(rains, any("낙뢰" in p[3] for _, p in parts))
    icon = "⚡" if any(p[0] == "⚡" for _, p in parts) else ("🌧" if lvl == 2 else ("🌥" if lvl == 1 else "☀"))
    bad = [f"{n} {p[2]}" for n, p in parts if p[1] > 0]
    msg = " / ".join(bad) if bad else parts[0][1][2]
    return icon, lvl, msg, src



LABEL = {-1: ("예보 전", "wn"), 0: ("산행 OK", "w0"), 1: ("주의", "w1"), 2: ("비", "w2")}


def tag(j):
    """판정 → (큰 글자 이름, css 클래스). 낙뢰는 따로 보라색."""
    icon, lvl = j[0], j[1]
    if icon == "⚡":
        return "낙뢰", "wt"
    return LABEL[lvl]


def course_photo(mts, region, key):
    """코스 사진 1장: 직접 고른 사진(photos.json) → 없으면 자동 검색(고른 사진이 하나도 없을 때만)."""
    if key in S.CHOSEN:
        return S.chosen_photo(key)
    for r in mts:
        ph = S.photo_for(r["name"], r.get("photo_q", "").strip() or None, must=region)
        if ph:
            return ph
    return None


def _load_ramblr():
    """램블러 기록에서 뽑아 둔 경로·고도·요약 (ramblr_data.json, 트립 번호별)."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ramblr_data.json")
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return {}


HERE = os.path.dirname(os.path.abspath(__file__))
RAMBLR = _load_ramblr()
# 램블러 캡처 그림: routes 폴더 아래 어디에 있든(routes/routes/ 처럼 겹쳐도) 트립 번호로 찾음
ROUTE_IMG = {f[:-4]: os.path.join(r, f) for r, _, fs in os.walk(os.path.join(HERE, "routes"))
             for f in fs if f.lower().endswith(".jpg")}


def _hm(t):
    """'6h 9m 44s' → '6시간 10분'."""
    m = re.match(r"(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?", (t or "").strip())
    if not m or not any(m.groups()):
        return t
    h, mi, se = (int(x or 0) for x in m.groups())
    mi += 1 if se >= 30 else 0
    h, mi = h + mi // 60, mi % 60
    return (f"{h}시간 " if h else "") + f"{mi}분"


def ramblr_list(mts):
    """코스의 램블러 기록: 링크 이름·주소, 거리·시간 등, 캡처 그림(routes/트립번호.jpg), 기록 요약."""
    out = []
    for r in mts:
        url = (r.get("ramblr") or "").strip()
        if not url:
            continue
        tid = url.rstrip("/").split("/")[-1]
        d = RAMBLR.get(tid) or {}
        x = {"label": (r.get("ramblr_label") or "").strip() or r["name"], "url": url}
        if d.get("dist"):
            x["stat"] = (f'{d["dist"]} · {_hm(d["dur"])} (걷는 시간 {_hm(d["move"])}) · 최고 {d["top"]:,}m · '
                         f'누적 상승 {d["gain"]:,}m · 난이도 {d["diff"]} · {"원점회귀" if d.get("loop") else "편도(차량 회수 필요)"}')
            x["notes"] = d.get("sum", [])
        if tid in ROUTE_IMG:
            x["img"] = f"routes/{tid}.jpg"
        out.append(x)
    return out


def build(group, rows, key, now, next_up):
    """한 챌린지의 화면 자료(dict). 코스는 '이번 토요일 날씨 좋은 순', 완등 코스는 맨 아래."""
    g = GROUPS[group]
    om = open_meteo(rows)
    sat, sun = target_days(now)
    fri = sat - timedelta(days=1)
    days = [now.date() + timedelta(days=i) for i in range(10)]
    courses = {}                                     # 하루 코스(1일 2산)로 묶기. course 칸이 비면 산 하나가 한 코스
    for r in sorted(rows, key=lambda x: (int(x.get("course") or 0) or 999, int(x["order"]))):
        courses.setdefault(r.get("course") or r["name"], []).append(r)
    from concurrent.futures import ThreadPoolExecutor
    todo_all = [r for r in rows if not r["done"].strip()]
    with ThreadPoolExecutor(max_workers=4) as ex:
        fc = dict(zip([r["name"] for r in todo_all], ex.map(lambda r: mountain_days(r, key, now, om[r["name"]]), todo_all)))
        cps = dict(zip(courses, ex.map(lambda kv: course_photo(kv[1], g["region"], f"{group}:{kv[0]}"), courses.items())))
    counted = [r for r in rows if r.get("counted", "").strip().upper() != "N"]
    done_n = sum(1 for r in counted if r["done"].strip())
    items, good_sat = [], []
    for no, (ck, mts) in enumerate(courses.items(), 1):
        todo = [r for r in mts if not r["done"].strip()]
        c = {"names": [{"no": f"{no}" + (f"-{i}" if len(mts) > 1 else ""), "name": r["name"], "done": bool(r["done"].strip())}
                       for i, r in enumerate(mts, 1)],
             "photo": cps[ck], "ramblr": ramblr_list(mts),
             "notes": [f'{r["name"]}: {r["note"]}' for r in mts if r["note"].strip()]}
        km, gain = mts[0].get("course_km", ""), mts[0].get("course_gain", "")
        if not (km and gain):                        # CSV에 없으면 램블러 기록 합계로
            recs = [RAMBLR.get(x["url"].rstrip("/").split("/")[-1]) for x in c["ramblr"]]
            recs = [x for x in recs if x]
            if recs:
                km, gain = f'{sum(float(x["dist"].split()[0]) for x in recs):.1f}', str(sum(x["gain"] for x in recs))
        c["stat"] = (f'{km}km · 누적 상승 {int(float(gain)):,}m' if km and gain else
                     ("거리·상승고도 미정" if len(mts) > 1 else f'{mts[0]["height_m"]}m'))
        if len(mts) > 1:
            c["badge"] = f"1일 {len(mts)}산"
        if (mts[0].get("page") or "").strip():       # 계획 상세 페이지 (m/<slug>/)
            c["page"], c["page_label"] = mts[0]["page"].strip(), (mts[0].get("page_label") or "").strip() or "계획 상세 페이지"
        if not todo:
            c["done"] = ", ".join(r["done"].strip() for r in mts)
            items.append((9, c))
            continue
        per = [(r["name"], fc[r["name"]]) for r in todo]
        c["days"], sat_lvl = [], 9
        for d in (fri, sat, sun):
            j = merge([(n, dj[d]) for n, dj in per]) if d in days else ("❔", -1, "예보 전", "")
            name, cls = tag(j) if d >= now.date() else ("지난 날", "wn")
            c["days"].append({"wd": WD[d.weekday()], "md": f"{d.month}/{d.day}", "we": d != fri, "ic": j[0] if d >= now.date() else "·",
                              "lb": name, "cls": cls, "msg": j[2] if d >= now.date() else "", "src": j[3] if d >= now.date() else "",
                              "warn": j[1] == 2 and d != fri})
            if d == sat:
                sat_lvl = j[1] if j[1] >= 0 else 8
                if j[1] == 0:
                    good_sat.append(" + ".join(r["name"] for r in todo))
        items.append((sat_lvl, c))
    items.sort(key=lambda x: x[0])
    total = len(counted)
    return {"title": g["title"], "info": g["info"], "link": g["link"], "done_n": done_n, "total": total,
            "sat": f"{sat}", "good_sat": good_sat, "generated": f"{now:%Y-%m-%d %H:%M}", "next": f"{next_up:%Y-%m-%d %H:%M}",
            "courses": [c for _, c in items]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default="challenges.csv")
    ap.add_argument("--report-dir", default="challenge")
    ap.add_argument("--schedule", default=",".join(f"{h:02d}:16" for h in range(24)))
    a = ap.parse_args()
    key = os.environ.get("KMA_AUTH_KEY", "")
    now = datetime.now(KST)
    rows = list(csv.DictReader(open(a.csv, encoding="utf-8-sig")))
    os.makedirs(os.path.join(a.report_dir, "routes"), exist_ok=True)
    next_up = S.next_slot(now, a.schedule)
    S.IMG_DIR = os.path.join(a.report_dir, "img")
    import shutil                                    # 램블러 캡처 그림을 routes/ 로 복사
    for tid, src in ROUTE_IMG.items():
        shutil.copyfile(src, os.path.join(a.report_dir, "routes", f"{tid}.jpg"))
    cache = os.path.join(a.report_dir, "cache.json")
    S.load_cache(cache)
    for grp in GROUPS:
        sub = [r for r in rows if r["group"] == grp]
        if not sub:
            continue
        try:
            data = build(grp, sub, key, now, next_up)
        except BaseException as ex:                  # 기상청 접속 실패(sys.exit) 포함: 지난번 자료를 그대로 둠
            import traceback
            traceback.print_exc()
            S.log(f"{grp}: 이번엔 못 만들어 지난번 자료 유지 ({type(ex).__name__})")
            continue
        with open(os.path.join(a.report_dir, f"{grp}.json"), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=0)
        S.log(f"{data['title']}: {grp}.json 저장 (완등 {data['done_n']}/{data['total']})")
    S.save_cache(cache)


if __name__ == "__main__":
    main()
