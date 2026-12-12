#!/usr/bin/env python3
"""
산행 목록용 기상청 예보 수집 (기상청 API허브)

hikes.json 의 각 산행에 대해 산행일 예보를 받아 weather.json 으로 저장합니다.
값이 없으면 다음 단계로 넘어갑니다:  산악예보 → 단기예보 → 중기예보 → (페이지에서) 해외 모델
  - 산악예보(기상청 주요 산 153곳, 약 +5일): 산 정상 지점의 날씨·기온·바람·강수확률
      hikes.json 에 "mtn_id"(날씨누리 산 코드, 예: 11F005P1)와 "mtn_name"을 넣어 두면 사용.
      API 의 산 번호(mountainNum)는 처음 한 번 자동으로 찾아 weather.json 에 기억합니다.
      직접 알고 있으면 "mtn_num" 에 넣어도 됩니다.
  - 산행일이 단기예보 범위(약 3~4일) 안이면: 단기예보(5km 격자, 산행지 좌표)
      → 하늘·강수형태, 최저/최고기온, 산행시간(08~15시) 최대 풍속·강수확률
  - 그보다 멀면: 중기예보(육상: 지역 단위 하늘·강수확률 / 기온: 가까운 지점)
      → 풍속은 중기예보에 없어 비워 둠
  - 지난 산행이나 예보 범위(약 10일) 밖이면 건너뜀

준비
  - 환경변수 KMA_AUTH_KEY (기상청 API허브 인증키)
  - API허브 '활용신청':
      · 예특보 > 단기예보 > 동네예보 조회(getVilageFcst)
      · 예특보 > 중기예보 > 2. 중기예보 조회 (2.2 중기기온조회 getMidTa, 2.3 중기육상예보조회 getMidLandFcst)
      · 융합기상 > 산업 > 5. 산악예보 조회 (getMountainWeather)
  - (선택) 환경변수 DATA_GO_KR_KEY : 공공데이터포털 '기상청_단기예보/중기예보 조회서비스' 키
      → API허브가 막히거나 응답이 없을 때 자동으로 공공데이터포털로 한 번 더 시도
  - pip install requests

실행
  python scripts/kma_weather.py --hikes hikes.json --out weather.json
  python scripts/kma_weather.py ... --debug     # 응답 원문 일부를 화면에 출력
  python scripts/kma_weather.py --check         # API 3종을 한 번씩 불러 상태만 점검(파일 저장 안 함)

받지 못했을 때 자동으로 하는 일 (순서대로)
  1) 같은 주소로 최대 3번 재시도 (3초·8초 간격)
  2) 직전 발표분으로 다시 요청 (단기 3시간 전, 중기 하루 전)
  3) DATA_GO_KR_KEY 가 있으면 공공데이터포털 주소로 같은 요청
  4) 단기예보가 안 되면 중기예보로 (산행 3~4일 전 구간)
  5) 그래도 없으면 weather.json 의 이전 값 유지 → 페이지는 해외 모델 참고값으로 표시
  6) 하나도 못 받으면 종료코드 2 → 워크플로가 3분 뒤 한 번 더 실행
"""
import argparse, json, math, os, re, sys, time
from datetime import datetime, timedelta, timezone, date

import requests

KST = timezone(timedelta(hours=9))
HUB = "https://apihub.kma.go.kr/api"
DGK = "https://apis.data.go.kr/1360000"          # 공공데이터포털(예비)
DEBUG = False
KEYS = {}
STATS = []                                         # 요약표용 (api, 경로, 결과)

# 공공데이터포털/API허브 결과코드
RESULT_MSG = {
    "00": "정상", "01": "어플리케이션 에러", "02": "DB 에러", "03": "데이터 없음(NO_DATA, 아직 발표 전이거나 지역코드 오류)",
    "04": "HTTP 에러", "05": "서비스 연결 실패", "10": "잘못된 요청 파라미터", "11": "필수 파라미터 없음",
    "12": "서비스 없음/폐기", "20": "서비스 접근 거부", "21": "일시적으로 사용할 수 없는 키",
    "22": "일일 호출 한도 초과", "30": "등록되지 않은 키(활용신청 필요)", "31": "기한 만료된 키",
    "32": "등록되지 않은 IP", "99": "기타 에러",
}


def log(*a):
    print(" ".join(str(x) for x in a), file=sys.stderr)


# ---------------------------------------------------------------- 기상청 API 호출
def diagnose(txt):
    """응답 본문에서 결과코드를 찾아 사람이 읽을 수 있게."""
    m = re.search(r'"resultCode"\s*:\s*"?(\d+)', txt) or re.search(r"<resultCode>(\d+)</resultCode>", txt)
    if m:
        c = m.group(1).zfill(2)
        return c, RESULT_MSG.get(c, "알 수 없는 코드")
    m = re.search(r"<returnReasonCode>(\d+)</returnReasonCode>", txt)   # 공공데이터포털 키 오류(XML)
    if m:
        c = m.group(1).zfill(2)
        return c, RESULT_MSG.get(c, "알 수 없는 코드")
    return None, ""


def _is_utf8(b):
    try:
        b.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def _get_once(base, path, params, keyname, tries):
    name = path.rsplit("/", 1)[-1]
    for i in range(tries):
        try:
            r = requests.get(f"{base}/{path}", params=params, timeout=(10, 30))
            r.encoding = "euc-kr" if path.startswith("typ01/") and b"\xb0" in r.content[:20000] and not _is_utf8(r.content) else "utf-8"
            code, msg = diagnose(r.text)
            if r.status_code == 200 and code in (None, "00"):
                if DEBUG:
                    log(f"--- {name} ({keyname}) ---\n{r.text[:1500]}\n---")
                return r.text, "정상"
            why = f"HTTP {r.status_code}" + (f" / 결과코드 {code} {msg}" if code else "")
            log(f"  [{name}·{keyname}] {why} ({i + 1}/{tries}) {r.text[:150].strip() if not code else ''}")
            if r.status_code in (401, 403) or code in ("03", "10", "11", "12", "20", "22", "30", "31", "32"):
                return "", why                   # 재시도해도 같은 결과
        except requests.RequestException as e:
            why = f"요청 오류 {type(e).__name__}"
            log(f"  [{name}·{keyname}] {why} ({i + 1}/{tries})")
        if i < tries - 1:
            time.sleep([3, 8][min(i, 1)])
    return "", why


_MEMO = {}


def hub_get(path, params, key=None, tries=3):
    """① 기상청 API허브 → ② (키가 있으면) 공공데이터포털. 끝내 실패하면 빈 문자열.
    한 번 실행 안에서 같은 요청(같은 격자·지역·발표분)은 다시 부르지 않음."""
    mk = (path, tuple(sorted((k, str(v)) for k, v in params.items())))
    if mk in _MEMO:
        return _MEMO[mk]
    txt = _hub_get(path, params, key, tries)
    if txt:
        _MEMO[mk] = txt
    return txt


def _hub_get(path, params, key=None, tries=3):
    api = path.split("/", 2)[-1]                 # VilageFcstInfoService_2.0/getVilageFcst
    txt, why = "", "키 없음"
    if KEYS.get("hub"):
        txt, why = _get_once(HUB, path, dict(params, authKey=KEYS["hub"]), "API허브", tries)
        STATS.append((api, "API허브", why))
    if not txt and KEYS.get("dgk") and path.startswith("typ02/openApi/"):   # 공공데이터포털에 같은 API가 있는 것만
        log("  → 공공데이터포털로 다시 시도")
        txt, why2 = _get_once(DGK, api, dict(params, serviceKey=KEYS["dgk"]), "공공데이터포털", 2)
        STATS.append((api, "공공데이터포털", why2))
    return txt


def items_of(txt):
    """JSON 응답에서 item 목록만 꺼냄(구조가 조금 달라도 동작)."""
    try:
        data = json.loads(txt)
    except ValueError:
        return []
    out, stack = [], [data]
    while stack:
        x = stack.pop()
        if isinstance(x, dict):
            if "item" in x and isinstance(x["item"], (list, dict)):
                it = x["item"]
                out.extend(it if isinstance(it, list) else [it])
            else:
                stack.extend(x.values())
        elif isinstance(x, list):
            stack.extend(x)
    return out


# ---------------------------------------------------------------- 좌표 → 단기예보 격자
def latlon_to_grid(lat, lon):
    RE, GRID, SLAT1, SLAT2, OLON, OLAT, XO, YO = 6371.00877, 5.0, 30.0, 60.0, 126.0, 38.0, 43, 136
    d = math.pi / 180.0
    re_ = RE / GRID
    s1, s2, olon, olat = SLAT1 * d, SLAT2 * d, OLON * d, OLAT * d
    sn = math.log(math.cos(s1) / math.cos(s2)) / math.log(
        math.tan(math.pi * 0.25 + s2 * 0.5) / math.tan(math.pi * 0.25 + s1 * 0.5))
    sf = math.tan(math.pi * 0.25 + s1 * 0.5) ** sn * math.cos(s1) / sn
    ro = re_ * sf / math.tan(math.pi * 0.25 + olat * 0.5) ** sn
    ra = re_ * sf / math.tan(math.pi * 0.25 + lat * d * 0.5) ** sn
    theta = lon * d - olon
    theta = (theta + math.pi) % (2 * math.pi) - math.pi
    theta *= sn
    return int(ra * math.sin(theta) + XO + 0.5), int(ro - ra * math.cos(theta) + YO + 0.5)


# ---------------------------------------------------------------- 날씨 → 아이콘 종류
def kind_from_short(sky, pty):
    """단기예보 SKY(1 맑음, 3 구름많음, 4 흐림), PTY(0 없음, 1 비, 2 비/눈, 3 눈, 4 소나기)."""
    if pty in (1, 4):
        return "rain", "소나기" if pty == 4 else "비"
    if pty == 2:
        return "snow", "비/눈"
    if pty == 3:
        return "snow", "눈"
    return {1: ("clear", "맑음"), 3: ("partly", "구름많음"), 4: ("cloudy", "흐림")}.get(sky, ("cloudy", "흐림"))


def kind_from_text(wf):
    """중기예보 하늘 문구(맑음, 구름많음, 흐리고 비, 구름많고 눈 …)."""
    label = (wf or "").strip() or "-"
    wf = label.replace(" ", "")
    if "눈" in wf:
        return "snow", label
    if "비" in wf or "소나기" in wf:
        return "rain", label
    if "흐림" in wf or "흐리" in wf:
        return "cloudy", label
    if "구름" in wf:
        return "partly", label
    if "맑음" in wf:
        return "clear", label
    return "cloudy", label


def num_(v):
    return num(v)


def num(v):
    try:
        f = float(v)
        return None if f <= -90 else f
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------- 강수량·적설·체감온도
def amount(v):
    """'강수없음'·'1mm 미만'·'1.0mm'·'30.0~50.0mm'·'50.0mm 이상'·'적설없음'·'1.0cm' 같은 값 → 숫자(mm 또는 cm)."""
    if v is None:
        return 0.0
    t = str(v).replace(" ", "")
    if t in ("", "-", "0") or "없음" in t:
        return 0.0
    m = re.findall(r"[0-9]+(?:\.[0-9]+)?", t)
    if not m:
        return 0.0
    if "미만" in t:
        return 0.5                                   # '1mm 미만' → 조금
    if "~" in t and len(m) >= 2:
        return (float(m[0]) + float(m[1])) / 2
    return float(m[0])


def rain_snow(ser, hike):
    """산행시간 동안의 강수량(mm)·적설(cm) 합계. 예보에 값이 없으면 None."""
    out = {}
    for cat, key in (("PCP", "pcp"), ("SNO", "sno")):
        vals = [amount(v) for h, v in ser.get(cat, {}).items() if h in hike]
        if vals:
            out[key] = round(sum(vals), 1)
    return out


def wind_chill(t, ms):
    """기상청 체감온도(겨울철): 기온 10℃ 이하, 풍속 1.3m/s 이상일 때만 바람 효과 적용."""
    if t is None:
        return None
    if ms is None or t > 10 or ms < 1.3:
        return t
    v = (ms * 3.6) ** 0.16
    return 13.12 + 0.6215 * t - 11.37 * v + 0.3965 * v * t


def feels_min(ser, hike):
    """산행시간 중 가장 낮은 체감온도."""
    tmp = {h: num(v) for h, v in ser.get("TMP", {}).items() if h in hike and num(v) is not None}
    wsd = {h: num(v) for h, v in ser.get("WSD", {}).items() if h in hike and num(v) is not None}
    vals = [wind_chill(t, wsd.get(h)) for h, t in tmp.items()]
    vals = [x for x in vals if x is not None]
    return round(min(vals)) if vals else None


def summer_feels(t, rh):
    """기상청 여름철 체감온도 (습구온도 이용, 5~9월)."""
    if t is None or rh is None:
        return t
    tw = (t * math.atan(0.151977 * (rh + 8.313659) ** 0.5) + math.atan(t + rh) - math.atan(rh - 1.67633)
          + 0.00391838 * rh ** 1.5 * math.atan(0.023101 * rh) - 4.686035)
    return -0.2442 + 0.55399 * tw + 0.45535 * t - 0.0022 * tw * tw + 0.00278 * tw * t + 3.0


def hourly(ser, day):
    """그날 시간대별 예보 (기상청 페이지처럼 표로 보여 주기 위함). 예보가 있는 시각만 담음(1시간 또는 3시간 간격)."""
    rows = []
    for h in sorted(ser.get("TMP", {})):
        t = num(ser["TMP"].get(h))
        if t is None:
            continue
        g = lambda c: ser.get(c, {}).get(h)
        wsd, reh = num(g("WSD")), num(g("REH"))
        sky, pty = int(num(g("SKY")) or 1), int(num(g("PTY")) or 0)
        if g("PTY") is None and (amount(g("SNO")) > 0 or amount(g("PCP")) > 0):
            pty = 3 if amount(g("SNO")) > 0 else 1
        kind, text = kind_from_short(sky, pty)
        feels = summer_feels(t, reh) if day.month in (5, 6, 7, 8, 9) else wind_chill(t, wsd)
        pcp, sno = g("PCP"), g("SNO")
        rows.append({"h": h, "kind": kind, "text": text, "tmp": round(t),
                     "feels": None if feels is None else round(feels),
                     "pcp": None if pcp is None else amount(pcp), "pcpt": None if pcp is None else str(pcp),
                     "sno": None if sno is None else amount(sno),
                     "pop": None if num(g("POP")) is None else round(num(g("POP"))),
                     "wsd": None if wsd is None else round(wsd, 1),
                     "vec": None if num(g("VEC")) is None else round(num(g("VEC"))),
                     "reh": None if reh is None else round(reh)})
    return rows


# ---------------------------------------------------------------- 단기예보
def latest_short_base(now):
    base = now - timedelta(minutes=15)            # 발표 후 10분쯤 지나야 받을 수 있음
    while base.hour not in (2, 5, 8, 11, 14, 17, 20, 23):
        base -= timedelta(hours=1)
    return base.replace(minute=0, second=0, microsecond=0)


def hike_hours(h):
    """산행 시간(시) 범위. hikes.json 의 hike_start/hike_end ("08:30") 가 없으면 08~15시."""
    def hh(v, d):
        try:
            return int(str(v).split(":")[0])
        except (TypeError, ValueError):
            return d
    a, b = hh(h.get("hike_start"), 8), hh(h.get("hike_end"), 15)
    return range(a, max(a, b) + 1)


def covers(hours, hike):
    """예보 시각들이 산행 시간을 다 덮는지 (1시간·3시간 간격 모두 허용).
    예보 끝자락(예: 그날 00시 한 칸)만 있으면 False → 다음 단계 예보(중기)를 씀."""
    hs = sorted(hours)
    return bool(hs) and hs[0] <= hike.start + 2 and hs[-1] >= hike.stop - 1 - 2


def short_forecast(lat, lon, day, key, now, hike=range(8, 16)):
    nx, ny = latlon_to_grid(lat, lon)
    base = latest_short_base(now)
    for b in (base, base - timedelta(hours=3)):
        txt = hub_get("typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst", {
            "pageNo": 1, "numOfRows": 1500, "dataType": "JSON",
            "base_date": b.strftime("%Y%m%d"), "base_time": f"{b.hour:02d}00", "nx": nx, "ny": ny}, key)
        its = items_of(txt)
        if its:
            break
        log(f"  단기예보 {b:%m-%d %H}시 발표분 없음 → 직전 발표분 시도")
    else:
        return None
    d = day.strftime("%Y%m%d")
    ser = {}
    for it in its:
        if it.get("fcstDate") != d:
            continue
        ser.setdefault(it.get("category"), {})[int(it.get("fcstTime", 0)) // 100] = it.get("fcstValue")
    if not ser.get("TMP"):
        return None                               # 그날 예보가 아직 없음
    if not covers(ser["TMP"].keys(), hike):
        log(f"  단기예보가 산행시간({hike.start}~{hike.stop - 1}시)을 다 덮지 못함 → 중기예보")
        return None
    tmp = {h: num(v) for h, v in ser["TMP"].items() if num(v) is not None}
    tmin = num(next(iter(ser.get("TMN", {}).values()), None))
    tmax = num(next(iter(ser.get("TMX", {}).values()), None))
    if tmin is None:
        tmin = min(tmp.values())
    if tmax is None:
        tmax = max(tmp.values())
    wsd = [num(v) for h, v in ser.get("WSD", {}).items() if h in hike and num(v) is not None]
    pop = [num(v) for h, v in ser.get("POP", {}).items() if h in hike and num(v) is not None]
    # 산행시간 중 가장 궂은 상태를 대표로 (강수 > 흐림 > 구름많음 > 맑음)
    ptys = [int(num(v) or 0) for h, v in ser.get("PTY", {}).items() if h in hike]
    skys = [int(num(v) or 1) for h, v in ser.get("SKY", {}).items() if h in hike]
    pty = max(ptys, key=lambda p: (p != 0, p)) if any(ptys) else 0
    sky = max(skys) if skys else 1
    kind, text = kind_from_short(sky, pty)
    return {"source": "기상청 단기예보", "base": b.strftime("%m/%d %H시 발표"),
            "kind": kind, "text": text, "tmin": round(tmin), "tmax": round(tmax),
            "wind": round(max(wsd), 1) if wsd else None, "pop": round(max(pop)) if pop else None,
            "feels": feels_min(ser, hike), **rain_snow(ser, hike), "hours": hourly(ser, day),
            "grid": f"{nx},{ny}"}


# ---------------------------------------------------------------- 중기예보
def latest_mid_base(now):
    """중기예보는 2026.11.27.부터 하루 1회(18시) 발표. 18:20 이전이면 전날 18시 발표분."""
    t = now - timedelta(minutes=20)
    if t.hour < 18:
        t -= timedelta(days=1)
    return t.replace(hour=18, minute=0, second=0, microsecond=0)


def mid_fields(txt):
    its = items_of(txt)
    return its[0] if its else {}


def mid_forecast(land_reg, ta_reg, ta_name, day, key, now, land_name="전북"):
    base = latest_mid_base(now)
    for b in (base, base - timedelta(days=1)):
        tm = b.strftime("%Y%m%d%H%M")
        land = mid_fields(hub_get("typ02/openApi/MidFcstInfoService/getMidLandFcst", {
            "pageNo": 1, "numOfRows": 10, "dataType": "JSON", "regId": land_reg, "tmFc": tm}, key))
        if land:
            break
        log(f"  중기예보 {b:%m-%d %H}시 발표분 없음 → 직전 발표분 시도")
    else:
        return None
    ta = mid_fields(hub_get("typ02/openApi/MidFcstInfoService/getMidTa", {
        "pageNo": 1, "numOfRows": 10, "dataType": "JSON", "regId": ta_reg, "tmFc": tm}, key)) if ta_reg else {}
    n = (day - b.date()).days                     # 발표일로부터 며칠 뒤인지 (필드 이름의 숫자)
    # 오전/오후가 나뉜 날은 둘 중 더 궂은 쪽, 8일 이후는 하루 값
    wf_am, wf_pm, wf = land.get(f"wf{n}Am"), land.get(f"wf{n}Pm"), land.get(f"wf{n}")
    pop_vals = [num(land.get(k)) for k in (f"rnSt{n}Am", f"rnSt{n}Pm", f"rnSt{n}")]
    pop_vals = [p for p in pop_vals if p is not None]
    texts = [w for w in (wf_am, wf_pm, wf) if w]
    if not texts:
        return None                               # 그날이 중기예보 범위 밖
    rank = {"clear": 0, "partly": 1, "cloudy": 2, "rain": 3, "snow": 4}
    kind, text = max((kind_from_text(w) for w in texts), key=lambda k: rank[k[0]])
    tmin, tmax = num(ta.get(f"taMin{n}")), num(ta.get(f"taMax{n}"))
    return {"source": "기상청 중기예보", "base": b.strftime("%m/%d %H시 발표"),
            "kind": kind, "text": text,
            "tmin": None if tmin is None else round(tmin), "tmax": None if tmax is None else round(tmax),
            "wind": None, "pop": round(max(pop_vals)) if pop_vals else None,
            "note": f"하늘·강수확률은 {land_name} 지역, 기온은 {ta_name} 기준"}


# ---------------------------------------------------------------- 산악예보
MTN_PATH = "typ08/getMountainWeather"
MTN_COLS = ["mountainNum", "baseDate", "baseTime", "category", "fcstDate", "fcstTime", "fcstValue", "nx", "ny"]


def mtn_rows(txt):
    """산악예보 응답 → dict 목록. JSON 이든 텍스트(쉼표/공백 구분)든 받아 줌."""
    rows = items_of(txt)
    if rows:
        return rows
    cols, out = MTN_COLS, []
    for line in txt.splitlines():
        line = line.strip().lstrip("#").strip()
        if not line or line.startswith("<"):
            continue
        parts = [x.strip() for x in re.split(r"[,\t]" if ("," in line or "\t" in line) else r"\s+", line)]
        if any(p in ("category", "fcstValue") for p in parts):     # 머리글 줄
            cols = parts
            continue
        if len(parts) >= 7 and parts[0].lstrip("-").isdigit():
            out.append(dict(zip(cols, parts)))
    return out


def mtn_call(num, b, tries=2):
    return hub_get(MTN_PATH, {"mountainNum": num, "base_date": b.strftime("%Y%m%d"),
                              "base_time": f"{b.hour:02d}00"}, tries=tries)


def find_mountain(h, now):
    """mountainNum 을 모를 때: 1번부터 차례로 불러 산 이름 또는 격자(nx,ny)가 맞는 번호를 찾음(한 번만)."""
    nx, ny = latlon_to_grid(h["lat"], h["lon"])
    name = h.get("mtn_name") or h.get("name", "")
    b = latest_short_base(now)
    best, mark = None, len(STATS)
    log(f"  산악예보 번호 찾는 중 ({name}, 격자 {nx},{ny})")
    misses, t0 = 0, time.time()
    for num in range(1, 201):
        if time.time() - t0 > 240:                 # 4분 넘게 걸리면 이번엔 포기(다음 실행에서 이어서)
            log("  찾는 데 너무 오래 걸려 중단 → 다음 실행에서 다시 찾기")
            del STATS[mark:]
            return None
        txt = mtn_call(num, b, tries=1)
        if not txt:
            if STATS and ("403" in STATS[-1][2] or "401" in STATS[-1][2]):
                log("  산악예보 API 권한 없음 → 찾기 중단 (활용신청 필요)")
                del STATS[mark + 1:]               # 권한 오류 한 줄만 요약표에 남김
                return None                        # 다음 실행에서 다시 시도
            misses += 1
            if misses >= 15:                       # 번호가 끝난 것으로 봄
                break
            continue
        misses = 0
        if name and name.replace(" ", "") in txt.replace(" ", ""):
            log(f"  → {num}번 (이름 일치)")
            del STATS[mark:]
            return num
        rows = mtn_rows(txt)
        if rows:
            try:
                d = abs(int(rows[0].get("nx")) - nx) + abs(int(rows[0].get("ny")) - ny)
            except (TypeError, ValueError):
                continue
            if best is None or d < best[0]:
                best = (d, num, rows[0].get("nx"), rows[0].get("ny"))
    del STATS[mark:]                               # 찾기 과정의 호출은 요약표에서 뺌
    if best and best[0] <= 1:
        log(f"  → {best[1]}번 (격자 {best[2]},{best[3]})")
        return best[1]
    if best is None:
        log("  산악예보 응답이 하나도 없음 → 다음 실행에서 다시 찾기")
        return None
    log(f"  맞는 산악예보 지점을 못 찾음 (가장 가까운 후보: {best}) → 0으로 기억, 다시 찾지 않음")
    return 0


# 산악예보 지점 번호 (scripts/snow 의 top20_snow_mountains.csv · challenges.csv 기준). 여기 없으면 번호 찾기를 하지 않고 단기예보로
MTN_NUMS = {"11F004P1": 77, "11G001P1": 118, "11D004P1": 7, "11H003P1": 107, "11D001P1": 1, "11H002P1": 86, "11F002P2": 64,
            "11D002P1": 3, "11D003P1": 5, "11D014P0": 142, "11D010P1": 13, "11D019P0": 140, "11C006P1": 61, "11F019P1": 65,
            "11F003P1": 75, "11F005P1": 79, "11H005P1": 90, "11C005P1": 56, "11C002P1": 57, "11C001P1": 53, "11B001P1": 40,
            "11D025P0": 137, "11H015P1": 94, "11H042P0": 126, "11H012P1": 92, "11H013P1": 114, "11H039P0": 127}

SNAP_URL = "https://leontrail.github.io/hikes/snow/snow_fcst.json"
_snap = None


def snap():
    """설산 추천 페이지(snow/)가 이미 받아 둔 산악예보 원자료. 같은 발표분이면 API 를 다시 부르지 않음."""
    global _snap
    if _snap is None:
        try:
            loc = "snow/snow_fcst.json"         # 같은 실행에서 설산 페이지가 방금 받아 둔 산악예보 (저장소 합친 뒤)
            _snap = (json.load(open(loc, encoding="utf-8")) if os.path.exists(loc)
                     else requests.get(SNAP_URL, timeout=(10, 30)).json()).get("mtn") or {}
            log(f"설산 페이지 산악예보 {len(_snap)}곳 재사용 가능")
        except Exception as e:
            log(f"설산 페이지 산악예보를 못 받음 ({type(e).__name__}) → 필요하면 직접 받음")
            _snap = {}
    return _snap


def snap_rows(num, now):
    """공개된 원자료가 최근 발표분(지금 또는 직전 발표)이면 API 응답과 같은 모양의 행으로."""
    x = snap().get(str(num))
    if not x:
        return None, None
    b = datetime.strptime(x["base"], "%Y%m%d%H").replace(tzinfo=KST)
    if b < latest_short_base(now) - timedelta(hours=3):
        return None, None
    if any(t.startswith("None") for vs in x["ser"].values() for t in list(vs)[:3]):   # 날짜가 빠진 옛 형식이면 쓰지 않음
        return None, None
    rows = [{"category": c, "fcstDate": t[:8], "fcstTime": t[8:] + "00", "fcstValue": v}
            for c, vs in x["ser"].items() for t, v in vs.items()]
    return rows, b


def mountain_forecast(num, day, now, hike=range(8, 16)):
    rows, b = snap_rows(num, now)
    if rows:
        log(f"  산악예보 {b:%m-%d %H}시 발표분 — 설산 페이지가 받은 값 재사용 (API 호출 없음)")
    else:
        base = latest_short_base(now)
        for b in (base, base - timedelta(hours=3)):
            rows = mtn_rows(mtn_call(num, b))
            if rows:
                break
            log(f"  산악예보 {b:%m-%d %H}시 발표분 없음 → 직전 발표분 시도")
        else:
            return None
    d = day.strftime("%Y%m%d")
    ser = {}
    for it in rows:
        if str(it.get("fcstDate")) != d:
            continue
        try:
            hh = int(str(it.get("fcstTime", "0")).zfill(4)) // 100
        except ValueError:
            continue
        ser.setdefault(it.get("category"), {})[hh] = it.get("fcstValue")
    tmp = {h: num_(v) for h, v in ser.get("TMP", {}).items() if num_(v) is not None}
    if not any(h in hike for h in tmp):
        return None                               # 그날 산행시간 예보가 아직 없음
    partial = not covers(tmp.keys(), hike)         # 산행시간 일부만 있음 → 나머지는 단기예보로 채움
    tmin = num_(next(iter(ser.get("TMN", {}).values()), None))
    tmax = num_(next(iter(ser.get("TMX", {}).values()), None))
    tmin = min(tmp.values()) if tmin is None else tmin
    tmax = max(tmp.values()) if tmax is None else tmax
    wsd = [num_(v) for h, v in ser.get("WSD", {}).items() if h in hike and num_(v) is not None]
    pop = [num_(v) for h, v in ser.get("POP", {}).items() if h in hike and num_(v) is not None]
    skys = [int(num_(v) or 1) for h, v in ser.get("SKY", {}).items() if h in hike]
    ptys = [int(num_(v) or 0) for h, v in ser.get("PTY", {}).items() if h in hike]
    if not ptys:                                   # PTY 가 없으면 강수량·적설로 판단
        wet = lambda v: v not in (None, "", "0", "강수없음", "적설없음") and num_(v) != 0
        sno = any(wet(v) for h, v in ser.get("SNO", {}).items() if h in hike)
        pcp = any(wet(v) for h, v in ser.get("PCP", {}).items() if h in hike)
        ptys = [3 if sno else 1 if pcp else 0]
    pty = max(ptys, key=lambda p: (p != 0, p)) if any(ptys) else 0
    kind, text = kind_from_short(max(skys) if skys else 1, pty)
    return {"source": "기상청 산악예보", "base": b.strftime("%m/%d %H시 발표"),
            "kind": kind, "text": text, "tmin": round(tmin), "tmax": round(tmax),
            "wind": round(max(wsd), 1) if wsd else None, "pop": round(max(pop)) if pop else None,
            "feels": feels_min(ser, hike), **rain_snow(ser, hike), "hours": hourly(ser, day),
            "note": "산 정상 지점 기준", "partial": partial}


def merge_hours(mtn, short):
    """산악예보(1시간)가 산행시간 일부만 있을 때: 빈 시각을 단기예보로 채우고, 요약은 단기예보 기준으로."""
    have = {r["h"] for r in mtn.get("hours", [])}
    last = max(have) if have else -1
    rows = mtn.get("hours", []) + [r for r in short.get("hours", []) if r["h"] > last]
    w = dict(short)
    w.update({"source": "기상청 산악예보+단기예보", "base": mtn["base"], "hours": rows,
              "note": f"{last:02d}시까지 산악예보, 이후 단기예보"})
    return w


def web_picks(hikes):
    """웹에서 고른 산(Apps Script picks)도 예보 대상에 넣음.
    schedule.json 의 form.api 에서 picks 를 받고, m/mountains.json 의 좌표·산악예보 코드(mtn_id)로 항목을 만듦.
    dir 은 'm-<slug>-<날짜>' (index.html 이 weather.json 에서 이 이름으로 찾음). 후보가 여러 곳이면 모두."""
    try:
        api = json.load(open("schedule.json", encoding="utf-8")).get("form", {}).get("api")
        mts = {m["slug"]: m for m in json.load(open("m/mountains.json", encoding="utf-8"))["mountains"]}
        if not api:
            return []
        picks = requests.get(api, timeout=(10, 30)).json().get("picks") or {}
    except Exception as e:                          # 못 받아도 hikes.json 만으로 계속
        log(f"웹에서 고른 산 목록을 받지 못함 ({e}) → hikes.json 만 사용")
        return []
    have = {(h["date"], h.get("dir")) for h in hikes}
    out = []
    for d, p in sorted(picks.items()):
        if not p or not p.get("slug"):
            continue
        if p["slug"] == "undecided" and int(d[5:7]) in (12, 1, 2, 3):
            # 겨울 '설산 1순위로 선정 예정' 날: 설산 후보 산 페이지도 기상청 산악예보로 (설산 페이지가 받은 값만 씀 — API 추가 호출 없음)
            for m in mts.values():
                k = f"m-{m['slug']}-{d}"
                if m.get("kind") != "snow" or not (m.get("mtn_id") or (m.get("mtn_link") or {}).get("id")) or m.get("lat") is None or (d, k) in have:
                    continue
                have.add((d, k))
                out.append(mt_target(m, d, k, wk=True))
            continue
        for c in (p.get("cands") or [{"slug": p["slug"]}]):
            slug = "daedunsan" if c.get("slug") == "daedunsan-snow" else c.get("slug")
            m = mts.get(slug)
            if not m or m.get("lat") is None:
                continue                            # 산행지 미정·직접 적은 산은 좌표가 없어 건너뜀
            k = f"m-{slug}-{d}"
            if (d, k) in have:
                continue
            have.add((d, k))
            out.append(mt_target(m, d, k))
    log(f"웹에서 고른 산 {len(out)}곳도 예보 대상에 추가")
    return out


def mt_target(m, d, k, wk=False):
    # 산악예보 지점이 없는 산(함백산 등)은 상세 페이지처럼 가까운 산의 산악예보(mtn_link)를 씀
    ln = {} if m.get("mtn_id") else (m.get("mtn_link") or {})
    return {"date": d, "dir": k, "name": m.get("short") or m.get("name"), "lat": m["lat"], "lon": m["lon"],
            "hike_start": m.get("hike_start"), "hike_end": m.get("hike_end"),
            "mtn_id": m.get("mtn_id") or ln.get("id"), "mtn_name": m.get("mtn_name") or ln.get("name"), "mtn_sub": ln.get("name"),
            "mid_land": m.get("mid_land"), "mid_land_name": m.get("mid_land_name"),
            "mid_ta": m.get("mid_ta"), "mid_ta_name": m.get("mid_ta_name"), "wk": wk}


def weekend_targets(hikes):
    """산 목록에서 일정 없는 산을 누르면 상세 페이지가 '이번 주 토요일'(오늘이 토요일이면 오늘) 날씨를 보여 줌.
    그 날짜도 모든 산을 기상청 예보(산악예보 → 단기 → 중기)로 받아 둠. 해외 모델은 이것도 없을 때만 (페이지에서)."""
    try:
        mts = json.load(open("m/mountains.json", encoding="utf-8"))["mountains"]
    except (OSError, ValueError, KeyError):
        return []
    today = datetime.now(KST).date()
    d = (today + timedelta(days=(5 - today.weekday()) % 7)).isoformat()
    have = {(h["date"], h.get("dir")) for h in hikes}
    out = [mt_target(m, d, f"m-{m['slug']}-{d}", wk=True) for m in mts
           if m.get("lat") is not None and (d, f"m-{m['slug']}-{d}") not in have]
    log(f"이번 주 토요일({d}) 산 목록 {len(out)}곳도 예보 대상에 추가")
    return out


DAYS_OUT = "weather_days.json"


def days_targets(hikes):
    """설산 후보 산은 오늘부터 10일 뒤까지 날마다 기상청 예보(산악예보 → 단기 → 중기)를 받아 둠.
    설산 탭에서 날짜를 정하거나 바꾸면 그 날짜 값을 바로 보여 주려고 (다음 매시간 갱신을 기다리지 않게).
    같은 격자·지역·발표분은 한 번만 부르므로(hub_get 메모) 날짜를 늘려도 기상청 호출은 산마다 몇 번뿐.
    메인 페이지가 처음 받는 weather.json 이 커지지 않게 따로 weather_days.json 에 저장."""
    try:
        mts = json.load(open("m/mountains.json", encoding="utf-8"))["mountains"]
    except (OSError, ValueError, KeyError):
        return []
    today = datetime.now(KST).date()
    have = {h.get("dir") for h in hikes}
    out = []
    for m in mts:
        if m.get("kind") != "snow" or m.get("lat") is None:
            continue
        for k in range(0, 11):
            d = (today + timedelta(days=k)).isoformat()
            key = f"m-{m['slug']}-{d}"
            if key not in have:
                t = mt_target(m, d, key, wk=True)
                t["days"] = True
                out.append(t)
    log(f"설산 후보 날짜별 예보 {len(out)}건도 대상에 추가 ({DAYS_OUT})")
    return out


# ---------------------------------------------------------------- 메인
def main():
    global DEBUG
    ap = argparse.ArgumentParser()
    ap.add_argument("--hikes", default="hikes.json")
    ap.add_argument("--out", default="weather.json")
    ap.add_argument("--debug", action="store_true")
    ap.add_argument("--check", action="store_true", help="API 상태만 점검")
    a = ap.parse_args()
    DEBUG = a.debug

    KEYS["hub"] = os.environ.get("KMA_AUTH_KEY", "").strip()
    KEYS["dgk"] = os.environ.get("DATA_GO_KR_KEY", "").strip()
    if not (KEYS["hub"] or KEYS["dgk"]):
        sys.exit("환경변수 KMA_AUTH_KEY(또는 DATA_GO_KR_KEY)가 없습니다. 저장소 Settings → Secrets 를 확인하세요.")
    key = None
    if a.check:
        return check(json.load(open(a.hikes, encoding="utf-8")))
    hikes = json.load(open(a.hikes, encoding="utf-8"))
    hikes = hikes + web_picks(hikes)
    hikes = hikes + weekend_targets(hikes)
    dts = days_targets(hikes)
    days_keys = {h["dir"] for h in dts}
    hikes = hikes + dts
    t0 = time.time()
    old, mcache = {}, {}
    if os.path.exists(a.out):
        try:
            prev = json.load(open(a.out, encoding="utf-8"))
            old, mcache = prev.get("hikes", {}), prev.get("mtn_num", {})
        except ValueError:
            pass
    old_days = {}
    if os.path.exists(DAYS_OUT):
        try:
            old_days = json.load(open(DAYS_OUT, encoding="utf-8")).get("hikes", {})
        except ValueError:
            pass
    old = {**old_days, **old}                      # 날짜별 값도 이번 발표분이면 다시 부르지 않게
    mcache0 = dict(mcache)

    now = datetime.now(KST)
    out, targets, got = {}, 0, 0
    for h in hikes:
        day = date.fromisoformat(h["date"])
        left = (day - now.date()).days
        if left < 0 or not h.get("dir") or h.get("lat") is None:
            continue                               # 지난 산행·계획 페이지/좌표 없는 항목은 건너뜀
        log(f"{h['dir']} {h['name']} ({h['date']}, {left}일 남음)")
        if left > 10:
            log("  지난 산행이거나 예보 범위 밖 → 건너뜀")
            continue
        w = None
        if h.get("wk") and time.time() - t0 > 480:   # 8분 넘으면 토요일 목록·설산 날짜별은 이전 값 유지 (다음 실행에서 이어서)
            if h["dir"] in old:
                out[h["dir"]] = old[h["dir"]]
            continue
        if h.get("snap_only"):                     # 설산 후보: 설산 페이지가 받은 산악예보가 있을 때만 (없으면 해외 모델 참고값 그대로)
            x = next((v for v in snap().values() if v.get("mtId") == h["mtn_id"]), None)
            w = mountain_forecast(next(k for k, v in snap().items() if v is x), day, now, hike_hours(h)) if x and left <= 5 else None
            if w:
                w.pop("partial", None)
                w["got"] = now.strftime("%m/%d %H:%M")
                out[h["dir"]] = w
                log(f"  설산 후보 → {w['source']} {w['base']}: {w['text']} {w['tmin']}~{w['tmax']}°")
            elif h["dir"] in old:
                out[h["dir"]] = old[h["dir"]]
            else:
                log("  설산 페이지 산악예보 없음 → 건너뜀")
            continue
        cyc = latest_short_base(now).strftime("%Y%m%d%H")   # 기상청 단기·산악예보 발표 주기(3시간)
        o = old.get(h["dir"])
        if o and o.get("cyc") == cyc and (not h.get("mtn_sub") or o.get("mt") == h.get("mtn_id")):              # 이번 발표분은 이미 받아 둠 → 매시간 실행이어도 다시 부르지 않음 (실패했을 때만 다음 시간에 재시도)
            out[h["dir"]] = o
            log("  이번 발표분은 이미 받음 → 그대로 (기상청 호출 없음)")
            continue
        targets += 1
        # ① 산악예보 (주요 산만, 약 +5일)
        if h.get("mtn_id") and left <= 5:
            mnum = h.get("mtn_num") or mcache.get(h["mtn_id"]) or MTN_NUMS.get(h["mtn_id"])
            if mnum is None and not h.get("wk"):
                mnum = find_mountain(h, now)
                if mnum is not None:                # 0 = 못 찾음(다시 찾지 않음), None = 권한 문제 등(다음에 재시도)
                    mcache[h["mtn_id"]] = mnum
            if mnum:
                w = mountain_forecast(mnum, day, now, hike_hours(h))
                if w is None:
                    log("  산악예보 없음 → 단기예보")
                elif w.pop("partial", False):
                    s = short_forecast(h["lat"], h["lon"], day, key, now, hike_hours(h)) if left <= 4 else None
                    if s:
                        log("  산악예보가 산행시간 일부만 있음 → 나머지는 단기예보로 채움")
                        w = merge_hours(w, s)
        # ② 단기예보 → ③ 중기예보
        if w is None and left <= 4:
            w = short_forecast(h["lat"], h["lon"], day, key, now, hike_hours(h))
        if w is None and left >= 3 and h.get("mid_land"):
            w = mid_forecast(h["mid_land"], h.get("mid_ta"), h.get("mid_ta_name", ""), day, key, now, h.get("mid_land_name") or "전북")
        if w is None:
            if h["dir"] in old:
                log("  이번에 받지 못해 이전 값 유지")
                out[h["dir"]] = old[h["dir"]]
            continue
        if h.get("mtn_sub") and w["source"].startswith("기상청 산악예보"):
            w["source"] = w["source"].replace("기상청 산악예보", f"기상청 산악예보 (가까운 {h['mtn_sub']})", 1)
        got += 1
        log(f"  {w['source']} {w['base']}: {w['text']} {w['tmin']}~{w['tmax']}° 바람 {w['wind']} 강수 {w['pop']}%")
        w["got"] = now.strftime("%m/%d %H:%M")        # 이 값을 받은 시각
        w["cyc"] = cyc
        if h.get("mtn_sub"):
            w["mt"] = h["mtn_id"]                  # 가까운 산 산악예보로 받은 값 (바뀌면 다시 받으려고)
        if h.get("wk"):
            w["wk"] = True                         # 산행 일정이 아닌 미리 보기용 → 날이 지나도 보관하지 않음
        out[h["dir"]] = w

    # 설산 후보 날짜별 값은 weather_days.json 으로 따로
    days_out = {k: out.pop(k) for k in list(out) if k in days_keys}
    if days_out != old_days:
        with open(DAYS_OUT, "w", encoding="utf-8") as f:
            json.dump({"generated": now.strftime("%Y-%m-%d %H:%M"), "hikes": days_out}, f, ensure_ascii=False, separators=(",", ":"))
        log(f"저장: {DAYS_OUT} ({len(days_out)}건)")
    old = {k: v for k, v in old.items() if k not in days_keys}
    write_summary(out, targets)
    archive_past(old, out, hikes, now)
    try:
        observe_past(hikes, now)
    except Exception as e:                         # 관측 기록은 실패해도 예보 갱신은 그대로
        log(f"관측 기록 받기 중 오류: {type(e).__name__} {e}")
    if targets and not got:
        log("예보를 하나도 받지 못함 → 종료코드 2 (워크플로가 잠시 뒤 다시 시도)")
        exit_code = 2
    else:
        exit_code = 0

    if not targets and out == old and mcache == mcache0:   # 볼 산행이 없을 때만 파일을 건드리지 않음 (체크 시간은 매번 기록)
        log("예보 변화 없음 → weather.json 그대로")
        return exit_code
    doc = {"generated": now.strftime("%Y-%m-%d %H:%M"), "checked": now.strftime("%m/%d %H:%M"), "hikes": out, "mtn_num": mcache}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))   # 줄 맞춤 없이 (파일 3분의 1 작게, 페이지가 빨리 받음)
    log(f"저장: {a.out} ({len(out)}건)")
    return exit_code


ARCHIVE = "wx_archive.json"
def archive_past(old, out, hikes, now):
    """산행 날이 지나 weather.json 에서 빠지는 예보를 wx_archive.json 에 보관 (완료 기록 페이지가 그날 날씨로 씀).
    산행 당일 마지막으로 받은 예보가 남아요. 이미 보관된 값은 덮어쓰지 않아요."""
    dates = {h.get("dir"): h["date"] for h in hikes if h.get("dir")}
    gone = {k: v for k, v in old.items() if k not in out}
    if not gone:
        return
    try:
        arc = json.load(open(ARCHIVE, encoding="utf-8"))
    except (OSError, ValueError):
        arc = {}
    added = 0
    for k, v in gone.items():
        d = dates.get(k) or (k[-10:] if k.startswith("m-") else ("20" + k[:2] + "-" + k[2:4] + "-" + k[4:6] if k[:6].isdigit() else None))
        if not d or d >= now.date().isoformat() or k in arc or v.get("wk"):
            continue
        e = dict(v); e["date"] = d; e["archived"] = now.strftime("%m/%d %H:%M")
        arc[k] = e; added += 1
    if added:
        with open(ARCHIVE, "w", encoding="utf-8") as f:
            json.dump(arc, f, ensure_ascii=False, separators=(",", ":"))
        log(f"지난 산행 예보 {added}건을 {ARCHIVE} 에 보관")


# ---------------------------------------------------------------- 지난 산행의 관측 기록 (AWS)
def _num(x):
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return None if v <= -50 else v                 # -99.x, -999 = 결측


def _table(txt):
    """기상청 API허브 typ01 표(주석 # 줄 + 값 줄)를 [{열이름: 값}] 으로. 마지막 주석 줄 중 열이름이 있는 줄을 머리로 씀."""
    head, rows = None, []
    for ln in txt.splitlines():
        t = ln.strip()
        if not t:
            continue
        if t.startswith("#"):
            toks = re.split(r"[\s,]+", t.lstrip("#").strip())
            if len(toks) >= 4 and ":" not in toks and any(k in toks for k in ("STN", "STN_ID")):
                head, seen = [], set()
                for x in toks:                     # 같은 이름이 또 나오면(STN … STN AD) 뒤쪽은 이름을 바꿔 앞쪽 값을 지킴
                    head.append(x if x not in seen else x + "_2"); seen.add(x)
            continue
        if head:
            vals = re.split(r"\s*,\s*|\s+", t)
            rows.append(dict(zip(head, vals)))
    return rows


def _dist(a, b):
    from math import radians, sin, cos, asin, sqrt
    la1, lo1, la2, lo2 = map(radians, (a[0], a[1], b[0], b[1]))
    h = sin((la2 - la1) / 2) ** 2 + cos(la1) * cos(la2) * sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * asin(sqrt(h))


# ---------------------------------------------------------------- 산림청 산악기상관측 (국립산림과학원 산악기상정보시스템)
MT = "http://mtweather.nifos.go.kr"


def forest_stations():
    """산림청 산악기상관측소 목록 [{stn, name, lat, lon, alt, area}]. 못 받으면 []."""
    out = []
    for a in range(1, 18):
        try:
            r = requests.get(f"{MT}/mount/localMountList", params={"localArea": a}, timeout=(10, 20))
            for x in r.json():
                if x.get("lat") and x.get("lon"):
                    out.append({"stn": str(x["obsId"]), "name": re.sub(r"^\S+ ", "", x["obsName"]), "lat": float(x["lat"]),
                                "lon": float(x["lon"]), "alt": x.get("ht"), "area": a, "src": "forest"})
        except Exception as e:
            log(f"  산악기상 지점목록({a}) 실패: {type(e).__name__}")
            if not out and a == 1:
                return []
    return out


def forest_rows(st, date_, f, t, cycle):
    rows = []
    for p in range(1, 30):
        r = requests.get(f"{MT}/mount/periodPagingMountList", timeout=(10, 30), params={
            "localArea": st["area"], "cycle": cycle, "startDate": f"{date_} {f}", "endDate": f"{date_} {t}",
            "curPage": p, "optionsRadios2": "option2", "checkMount": st["stn"]})
        lst = r.json().get("list") or []
        rows += lst
        if len(lst) < 10:
            break
    return sorted(rows, key=lambda x: x["tm"])


def forest_obs(h, st, top, now):
    ok = lambda v: v is not None and v > -50
    f, t = (h.get("obs_from") or h.get("hike_start") or "09:00"), (h.get("obs_to") or h.get("hike_end") or "15:00")
    h1 = max(0, int(f[:2]) - OBS_PAD)
    h2 = min(23, int(t[:2]) + (1 if int(t[3:5]) > 0 else 0) + OBS_PAD)
    H = forest_rows(st, h["date"], f"{h1:02d}:00", f"{h2:02d}:00", 60)
    M = forest_rows(st, h["date"], f"{f[:2]}:00", f"{min(23, int(t[:2]) + 1):02d}:00", 10)
    hm_ = lambda x: int(x[:2]) * 60 + int(x[3:5])
    mm = [x for x in M if hm_(f) <= hm_(x["tm"][11:16]) <= hm_(t)]
    ta = [x["tm2m"] for x in mm if ok(x.get("tm2m"))]
    ws = [x["ws10m"] for x in mm if ok(x.get("ws10m"))]
    rt = [x["rnt"] for x in mm if ok(x.get("rnt"))]
    if not H:
        return None
    return {"date": h["date"], "from": f, "to": t, "pad": OBS_PAD, "ver": OBS_VER, "src": "forest", "stn": st["stn"],
            "station": st["name"], "alt": st["alt"], "km": round(_dist(top, (st["lat"], st["lon"])), 1),
            "tmin": min(ta) if ta else None, "tmax": max(ta) if ta else None, "wmax": max(ws) if ws else None, "gust": None,
            "rain": round(rt[-1] - rt[0], 1) if len(rt) > 1 and rt[-1] >= rt[0] else None, "re": None,
            "hours": [{"h": int(x["tm"][11:13]), "ta": x["tm2m"] if ok(x.get("tm2m")) else None, "ws": x["ws10m"] if ok(x.get("ws10m")) else None,
                       "wd": None, "gust": None, "rn": x["rn"] if ok(x.get("rn")) else None, "hm": x["hm2m"] if ok(x.get("hm2m")) else None, "re": None} for x in H],
            "got": now.strftime("%m/%d %H:%M")}


OBS_VER = 2                                        # 저장 형식이 바뀌면 올림 → 다시 받음 (2: 강수 감지 RE 추가)
OBS_PAD = 3                                        # 산행 3시간 전 ~ 하산 3시간 후까지 받음


def observe_past(hikes, now):
    """산행이 끝난 날(최근 30일)의 산행 시간대 AWS 매분 관측값을 받아 wx_archive.json 의 'obs-<날짜>' 에 보관.
    산(정상) 좌표에서 가장 가까운 AWS 관측소를 씀. 한 번 받으면 다시 받지 않음."""
    try:
        arc = json.load(open(ARCHIVE, encoding="utf-8"))
    except (OSError, ValueError):
        arc = {}
    today = now.date()
    todo = [h for h in hikes if h.get("lat") is not None and h.get("date")
            and 0 < (today - date.fromisoformat(h["date"])).days <= 30
            and not arc.get(f"obs-{h['date']}", {}).get("frozen") and arc.get(f"obs-{h['date']}", {}).get("ver") != OBS_VER and (h.get("log") or h.get("dir"))]
    if not todo:
        return
    dbg = arc.get("_obs_debug", {})
    st_txt = hub_get("typ01/url/stn_inf.php", {"inf": "AWS", "stn": "", "tm": now.strftime("%Y%m%d%H%M"), "help": "0"}, tries=2)
    if not st_txt:
        log("AWS 지점정보를 받지 못함 (API허브 활용신청 확인) → 관측 기록 건너뜀")
        return
    dbg["stn_inf"] = st_txt[:1200]
    stns = []
    for r in _table(st_txt):
        sid, lon, lat = r.get("STN_ID") or r.get("STN"), _num(r.get("LON")), _num(r.get("LAT"))
        if sid and lon and lat:
            stns.append({"stn": sid, "lat": lat, "lon": lon, "alt": _num(r.get("HT")), "name": r.get("STN_KO") or r.get("STN_NM") or sid})
    log(f"AWS 지점 {len(stns)}곳")
    fst = forest_stations()
    log(f"산림청 산악기상 지점 {len(fst)}곳")
    changed = False
    for h in todo:
        if not stns:
            break
        try:
            top = (h["lat"], h["lon"])
            fn = min(fst, key=lambda x: _dist(top, (x["lat"], x["lon"]))) if fst else None
            an = min(stns, key=lambda x: _dist(top, (x["lat"], x["lon"])))
            if fn and _dist(top, (fn["lat"], fn["lon"])) < _dist(top, (an["lat"], an["lon"])):   # 더 가까운 관측소를 씀
                o = forest_obs(h, fn, top, now)
                log(f"  {h['date']} {h.get('name')} → 산림청 {fn['name']}({fn['stn']}) {o and o['km']}km, {len(o['hours']) if o else 0}시간")
                if o:
                    arc[f"obs-{h['date']}"] = o
                    changed = True
                    continue
            changed |= _observe_one(h, stns, arc, dbg, now)
        except Exception as e:
            dbg["error"] = f"{h['date']}: {type(e).__name__} {e}"
            log("  관측 기록 오류:", dbg["error"])
    arc["_obs_debug"] = dbg
    with open(ARCHIVE, "w", encoding="utf-8") as fp:
        json.dump(arc, fp, ensure_ascii=False, separators=(",", ":"))
    if changed:
        log("관측 기록 보관 완료")


def _observe_one(h, stns, arc, dbg, now):
    if True:
        top = (h["lat"], h["lon"])
        near = sorted(stns, key=lambda s: _dist(top, (s["lat"], s["lon"])))[:5]
        f, t = (h.get("obs_from") or h.get("hike_start") or "09:00"), (h.get("obs_to") or h.get("hike_end") or "15:00")
        d = h["date"].replace("-", "")
        h1 = max(0, int(f[:2]) - OBS_PAD)
        th = min(23, int(t[:2]) + (1 if int(t[3:5]) > 0 else 0) + OBS_PAD)
        tm1, tm2 = d + f"{h1:02d}00", d + f"{th:02d}00"
        fm, tmm = int(f[:2]) * 60 + int(f[3:5]), int(t[:2]) * 60 + int(t[3:5])
        rows, s0 = [], near[0]
        for s0 in near:                            # 가까운 관측소에 자료가 없으면(휴지·결측) 다음 관측소
            txt = hub_get("typ01/cgi-bin/url/nph-aws2_min", {"tm1": tm1, "tm2": tm2, "stn": s0["stn"], "disp": "0", "help": "1"}, tries=2)
            rows = [r for r in _table(txt) if _num(r.get("TA")) is not None]
            dbg["aws_min_" + h["date"]] = f"stn={s0['stn']} {tm1}~{tm2} rows={len(rows)}\n" + (txt[-600:] or "(빈 응답)")
            log(f"  {h['date']} {h.get('name')} → AWS {s0['name']}({s0['stn']}) {_dist(top, (s0['lat'], s0['lon'])):.1f}km, 매분 {len(rows)}줄")
            if rows:
                break
        if not rows:
            return False
        def g(r, *ks):
            for k in ks:
                if k in r:
                    return _num(r[k])
            return None
        tk = next((k for k in rows[0] if k.startswith("YYMMDD") or k in ("TM", "YYYYMMDDHHMI")), None)
        re_min = {}                                # 시간별 강수 감지(RE=1) 분 수: 우량계에 안 잡히는 약한 눈·싸락눈도 잡힘
        for r in rows:
            tv = r.get(tk, "") if tk else ""
            if len(tv) >= 4 and _num(r.get("RE")) == 1:
                hh = int(tv[-4:-2]) + (1 if tv[-2:] != "00" else 0)   # 정시 값은 앞 1시간 → 09:01~10:00 은 10시 칸
                re_min[hh] = re_min.get(hh, 0) + 1
        hours = []
        for r in rows:
            tv = r.get(tk, "") if tk else ""
            if not tv.endswith("00"):
                continue
            hours.append({"h": int(tv[-4:-2]), "ta": g(r, "TA"), "ws": g(r, "WS10", "WS1"), "wd": g(r, "WD10", "WD1"),
                          "gust": g(r, "WSS"), "rn": g(r, "RN-60m", "RN_60M", "RN60"), "hm": g(r, "HM"), "re": re_min.get(int(tv[-4:-2]), 0)})
        def inhike(r):                             # 요약 값은 실제 산행 시간만
            tv = r.get(tk, "") if tk else ""
            return len(tv) >= 4 and fm <= int(tv[-4:-2]) * 60 + int(tv[-2:]) <= tmm
        hr = [r for r in rows if inhike(r)] or rows
        tas = [g(r, "TA") for r in hr if g(r, "TA") is not None]
        wss = [g(r, "WS10", "WS1") for r in hr if g(r, "WS10", "WS1") is not None]
        gs = [g(r, "WSS") for r in hr if g(r, "WSS") is not None]
        rd = [g(r, "RN-DAY", "RN_DAY") for r in hr if g(r, "RN-DAY", "RN_DAY") is not None]
        arc[f"obs-{h['date']}"] = {
            "date": h["date"], "from": f, "to": t, "pad": OBS_PAD, "ver": OBS_VER,
            "re": sum(1 for r in hr if _num(r.get("RE")) == 1), "stn": s0["stn"], "station": s0["name"], "alt": s0["alt"],
            "km": round(_dist(top, (s0["lat"], s0["lon"])), 1),
            "near": [{"stn": s["stn"], "name": s["name"], "alt": s["alt"], "km": round(_dist(top, (s["lat"], s["lon"])), 1)} for s in near[:3]],
            "tmin": min(tas) if tas else None, "tmax": max(tas) if tas else None,
            "wmax": max(wss) if wss else None, "gust": max(gs) if gs else None,
            "rain": round(rd[-1] - rd[0], 1) if len(rd) > 1 and rd[-1] >= rd[0] else None,
            "hours": hours, "got": now.strftime("%m/%d %H:%M")}
        return True


def write_summary(out, targets, title="기상청 예보 결과"):
    """GitHub Actions 실행 화면(Summary)에 표로 보여 줌 — 로그를 열지 않아도 원인 확인."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    lines = [f"### {title}", "", "| API | 경로 | 결과 |", "|---|---|---|"]
    lines += [f"| {a} | {p} | {w} |" for a, p, w in STATS] or ["| - | - | 호출 없음 |"]
    if out:
        lines += ["", "| 산행 | 출처 | 날씨 | 기온 | 바람 | 강수 |", "|---|---|---|---|---|---|"]
        lines += [f"| {d} | {w['source']} {w['base']} | {w['text']} | {w['tmin']}~{w['tmax']}° | "
                  f"{w['wind'] if w['wind'] is not None else '-'} | {w['pop']}% |" for d, w in out.items()]
    bad = [w for _, _, w in STATS if w != "정상"]
    if bad:
        lines += ["", "**받지 못한 항목이 있어요.** 저장소의 `TROUBLESHOOTING.md` 에서 결과 문구로 찾아보세요."]
    txt = "\n".join(lines) + "\n"
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write(txt)
    else:
        log(txt)


def check(hikes):
    """API 3종을 첫 산행 기준으로 한 번씩 불러 상태 확인."""
    now = datetime.now(KST)
    h = next((x for x in hikes if x.get("lat") is not None), None) or {"lat": 36.1225, "lon": 127.3196, "mid_land": "11F10000", "mid_ta": "11F10201"}
    nx, ny = latlon_to_grid(h["lat"], h["lon"])
    sb, mb = latest_short_base(now), latest_mid_base(now)
    log(f"점검: 단기 격자 {nx},{ny} / {sb:%m-%d %H}시, 중기 {h.get('mid_land')}·{h.get('mid_ta')} / {mb:%m-%d %H}시")
    log(f"키: API허브 {'있음' if KEYS['hub'] else '없음'}, 공공데이터포털 {'있음' if KEYS['dgk'] else '없음'}")
    t1 = hub_get("typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst", {
        "pageNo": 1, "numOfRows": 10, "dataType": "JSON", "base_date": sb.strftime("%Y%m%d"),
        "base_time": f"{sb.hour:02d}00", "nx": nx, "ny": ny}, tries=1)
    t2 = hub_get("typ02/openApi/MidFcstInfoService/getMidLandFcst", {
        "pageNo": 1, "numOfRows": 10, "dataType": "JSON", "regId": h.get("mid_land"),
        "tmFc": mb.strftime("%Y%m%d%H%M")}, tries=1)
    t3 = hub_get("typ02/openApi/MidFcstInfoService/getMidTa", {
        "pageNo": 1, "numOfRows": 10, "dataType": "JSON", "regId": h.get("mid_ta"),
        "tmFc": mb.strftime("%Y%m%d%H%M")}, tries=1)
    t4 = "-"
    mnum = h.get("mtn_num")
    if not mnum and h.get("mtn_id"):
        try:
            mnum = json.load(open("weather.json", encoding="utf-8")).get("mtn_num", {}).get(h["mtn_id"])
        except (OSError, ValueError):
            mnum = None
    if mnum:
        t4 = mtn_call(mnum, sb, tries=1)
    elif h.get("mtn_id"):
        t4 = mtn_call(1, sb, tries=1)              # 번호를 아직 모르면 1번으로 권한만 확인
    for n, t in (("단기예보", t1), ("중기육상", t2), ("중기기온", t3), ("산악예보", t4 if t4 != "-" else "")):
        log(f"  {n}: {'OK, 항목 ' + str(len(items_of(t))) + '개' if t else '실패'}")
    write_summary({}, 0, "기상청 API 점검")
    return 0 if (t1 and t2 and t3) else 2         # 산악예보는 없어도 단기·중기로 대신함


if __name__ == "__main__":
    sys.exit(main())
