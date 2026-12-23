#!/usr/bin/env python3
"""
설산 산행지 추천용 적설 데이터 수집 스크립트 (기상청 API허브 사용)

하는 일 (매시간 hikes 저장소 '기상청 예보 갱신' 작업에서 실행 → snow/snow.json, 화면은 메인 페이지 '설산' 탭)
  1) 현재 적설깊이(sd_tot)      : 기상청 고해상도(500m) 격자 관측분석
  2) 지난 7일 신적설 합계(sd_24h) : 같은 격자자료, 매일 00시 값 7개 합산
  3) 목표일 예보 : 산악예보(정상 기준, mountainNum) 우선, 없으면 단기예보(5km 격자)
     - 목표일 = 이번 토요일(토 11시부터는 일요일, 일 11시부터는 다음 주 토요일).
       그날 예보가 아직 없으면 예보가 있는 마지막 날 (--day 로 지정 가능)
     - 목표일 09시까지 신적설, 산행시간(08~15시) 눈 오는 시간, 영상 기온 시간, 비
  4) 점수 = 09시 예상적설 − 녹을 위험(0.5×영상시간 + 2×비mm, 단 쌓인 눈 이하) + 0.3×7일신적설 − 1.5×산행중 눈시간 − 0.05×강수확률(%)

준비
  - 기상청 API허브(apihub.kma.go.kr) 인증키를 환경변수로 넣습니다. (코드/채팅에 붙여넣지 마세요)
      export KMA_AUTH_KEY=발급받은키
  - API허브에서 아래 API를 각각 '활용신청' 해야 합니다.
      · 융합기상 > 고해상도 격자자료 > 1.3 특정지점 다중요소
      · 융합기상 > 산업 > 5. 산악예보 조회(getMountainWeather)
      · 예특보 > 단기예보 > 동네예보 조회(getVilageFcst)  ← mountainNum 없는 산(함백산 대체 등)용
  - pip install requests

실행 예 (저장소 맨 위 폴더에서)
  python scripts/snow/snow_report.py --csv scripts/snow/top20_snow_mountains.csv --report-dir snow
  python scripts/snow/snow_report.py --csv ... --only 설악산 --debug     # 응답 원문 확인용
"""
import argparse, csv, json, math, os, re, sys, threading, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import requests

KST = timezone(timedelta(hours=9))
HUB = "https://apihub.kma.go.kr/api"
DEBUG = False
LOGFILE = None
FAILS = 0            # 연속 실패 횟수 (접속 자체가 막혔을 때 빨리 멈추기 위함)
HUB_SLOTS = threading.BoundedSemaphore(4)   # 기상청 API허브 동시 요청 최대 4건(서버 부담·504 줄이기)
WORKERS = 6                                 # 산 여러 곳을 동시에 처리

# ---------------------------------------------------------------- 실행 간 캐시
# 지난 날짜의 일 신적설·찾아 둔 사진은 바뀌지 않으므로 지난 실행 결과를 다시 씀.
# 캐시는 웹페이지와 함께 cache.json 으로 배포되고, 다음 실행 때 내려받아 사용.
# 저장소 주인·이름은 GitHub Actions가 알려줌(GITHUB_REPOSITORY="계정/저장소") → 계정을 옮겨도 고칠 필요 없음
_REPO = os.environ.get("GITHUB_REPOSITORY", "leontrail/hikes")
# 캐시·예보 원자료는 저장소에 커밋된 snow/ 폴더에서 읽고 씀
REPORT_DIR = None
CACHE = {"obs": {}, "photo": {}}
CACHE_LOCK = threading.Lock()


def load_cache(local=None):
    global CACHE
    try:
        CACHE = json.load(open(local, encoding="utf-8"))
        CACHE.setdefault("obs", {})
        CACHE.setdefault("photo", {})
        log(f"캐시 불러옴: 관측 {len(CACHE['obs'])}건, 사진 {len(CACHE['photo'])}건")
    except Exception as e:
        log(f"캐시 없음(처음 실행이거나 내려받기 실패): {str(e)[:80]}")
        CACHE = {"obs": {}, "photo": {}}


def save_cache(path):
    cut = (datetime.now(KST) - timedelta(days=10)).strftime("%Y%m%d")
    CACHE["obs"] = {k: v for k, v in CACHE["obs"].items() if k.split("|")[1][:8] >= cut}
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(CACHE, f, ensure_ascii=False)


def log(*a):
    msg = " ".join(str(x) for x in a)
    print(msg, file=sys.stderr)
    if LOGFILE:                                   # PowerShell 리다이렉트 대신 UTF-8 파일로 직접 기록
        with open(LOGFILE, "a", encoding="utf-8") as f:
            f.write(msg + "\n")


# ---------------------------------------------------------------- 좌표 변환
def latlon_to_grid(lat, lon):
    """위경도 → 단기예보 격자(nx, ny). 기상청 Lambert Conformal Conic 공식."""
    RE, GRID, SLAT1, SLAT2, OLON, OLAT, XO, YO = 6371.00877, 5.0, 30.0, 60.0, 126.0, 38.0, 43, 136
    d = math.pi / 180.0
    re = RE / GRID
    s1, s2, olon, olat = SLAT1 * d, SLAT2 * d, OLON * d, OLAT * d
    sn = math.log(math.cos(s1) / math.cos(s2)) / math.log(
        math.tan(math.pi * 0.25 + s2 * 0.5) / math.tan(math.pi * 0.25 + s1 * 0.5))
    sf = math.tan(math.pi * 0.25 + s1 * 0.5) ** sn * math.cos(s1) / sn
    ro = re * sf / math.tan(math.pi * 0.25 + olat * 0.5) ** sn
    ra = re * sf / math.tan(math.pi * 0.25 + lat * d * 0.5) ** sn
    theta = lon * d - olon
    theta = (theta + math.pi) % (2 * math.pi) - math.pi
    theta *= sn
    return int(ra * math.sin(theta) + XO + 0.5), int(ro - ra * math.cos(theta) + YO + 0.5)


def num(v):
    try:
        f = float(v)
        return None if f <= -90 else f      # -99, -999 등 결측값
    except (TypeError, ValueError):
        return None


def find_values(payload, key):
    """JSON/CSV 어느 형태든 key 컬럼 값을 모두 찾아 숫자 리스트로 반환."""
    out = []
    try:
        data = json.loads(payload)
        stack = [data]
        while stack:
            x = stack.pop()
            if isinstance(x, dict):
                for k, v in x.items():
                    if k.lower() == key and not isinstance(v, (dict, list)):
                        out.append(num(v))
                    else:
                        stack.append(v)
            elif isinstance(x, list):
                stack.extend(x)
        return [v for v in out if v is not None]
    except ValueError:
        pass
    header = None                                  # CSV 형태
    for line in payload.splitlines():
        cells = [c.strip() for c in re.split(r"[,\s]+", line.strip("# ").strip()) if c.strip()]
        if not cells:
            continue
        low = [c.lower() for c in cells]
        if key in low:
            header = low
            continue
        if header and len(cells) == len(header):
            v = num(cells[header.index(key)])
            if v is not None:
                out.append(v)
    return out


# ---------------------------------------------------------------- 기상청 API
T_START = time.time()
HUB_BUDGET = 14 * 60     # 기상청 조회에 쓰는 최대 시간(초) — 넘으면 남은 조회를 건너뜀 (작업 제한 30분 안에 배포까지 끝나게)
DEADLINE_HIT = False
def hub_get(path, params, key, tries=4):
    """API허브 호출. 504·시간초과는 서버가 잠깐 바쁜 경우가 많아 간격을 늘려가며 재시도."""
    global FAILS
    shown = {k: v for k, v in params.items()}
    params = dict(params, authKey=key)
    name = path.rsplit("/", 1)[-1]
    conn_err = False
    global DEADLINE_HIT
    if time.time() - T_START > HUB_BUDGET:            # 기상청 서버가 느린 날: 정해진 시간이 지나면 더 부르지 않고 받은 것만으로 마무리
        if not DEADLINE_HIT:
            log(f"  기상청 응답이 느려 {HUB_BUDGET // 60}분이 지남 → 남은 조회는 건너뛰고 받은 값으로 리포트를 만듦")
            DEADLINE_HIT = True
        return ""
    for attempt in range(tries):
        if time.time() - T_START > HUB_BUDGET:
            break
        t0 = time.time()
        try:
            with HUB_SLOTS:
                r = requests.get(f"{HUB}/{path}", params=params, timeout=(10, 30))
            r.encoding = "utf-8"                     # 한글 예보값(강수없음 등)이 깨지지 않도록 고정
            if r.status_code == 200:
                if DEBUG:
                    log(f"--- {name} {shown} ({time.time() - t0:.1f}s)\n{r.text[:3000]}\n---")
                FAILS = 0
                return r.text
            log(f"  [{name}] HTTP {r.status_code} ({attempt + 1}/{tries}) {r.text[:200].strip()}")
            if r.status_code in (401, 403):          # 키·권한 문제는 재시도해도 소용없음
                break
        except requests.RequestException as e:
            conn_err = isinstance(e, (requests.ConnectionError, requests.ConnectTimeout))
            log(f"  [{name}] 요청 오류({attempt + 1}/{tries}, {time.time() - t0:.0f}s): {type(e).__name__}")
        if attempt < tries - 1:
            time.sleep([2, 4, 8][min(attempt, 2)])
    log(f"  [{name}] {tries}번 모두 실패 → 이 항목은 빈 값으로 처리")
    if not conn_err:          # 504 등 서버가 바쁜 경우는 건너뛰고 계속 (접속 자체가 안 될 때만 중단)
        return ""
    FAILS += 1
    if FAILS >= 3:
        sys.exit("기상청 API허브에 연속으로 접속하지 못해 중단합니다. 잠시 후 다시 실행해 보세요.")
    return ""


def grid_obs(lat, lon, tm, obs, key, cache=False):
    """고해상도 격자 관측분석값 (특정지점 다중요소). tm 시각(30분 단위) 1개 값.
    cache=True: 지난 시각 값(일 신적설 등)은 바뀌지 않으므로 캐시에서 꺼내 씀."""
    t = tm.strftime("%Y%m%d%H%M")
    ck = f"{lat:.4f},{lon:.4f}|{t}|{','.join(obs)}"
    if cache and ck in CACHE["obs"]:
        return CACHE["obs"][ck]
    txt = hub_get("typ01/url/sfc_nc_var.php", {
        "tm1": t, "tm2": t, "lat": f"{lat:.5f}", "lon": f"{lon:.5f}",
        "obs": ",".join(obs), "itv": 30, "help": 0, "disp": 1}, key)
    vals = {o: (find_values(txt, o) or [None])[-1] for o in obs}
    out = {o: (None if v is None else max(0.0, v)) for o, v in vals.items()}   # 분석값의 -0.1 같은 음수는 0으로
    if cache and all(v is not None for v in out.values()):
        with CACHE_LOCK:
            CACHE["obs"][ck] = out
    return out


def sno_to_cm(v, step_h=1, pcp=None):
    """눈의양(SNO) 문자열 → cm.
    정량값: '적설없음', '1.0cm 미만', '1.0~5.0cm', '5.0~10.0cm', '10.0~20.0cm', '20.0cm 이상', '2.5cm'
    연장기간(3시간 간격) 정성코드: 0 강설없음, 1 시간당 1cm 미만, 2 시간당 1cm 이상"""
    v = str(v).replace(" ", "")
    if not v or "없음" in v or v in ("-", "null"):
        return 0.0
    if v in ("0", "1", "2"):                       # 정성코드 → 보수적으로 환산
        return {"0": 0.0, "1": 0.5, "2": 1.0}[v] * step_h
    nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", v)]
    if not nums:
        return 0.0
    # 범위·'미만'은 같은 시각 강수량(PCP, mm)으로 좁힘: 산 정상 눈은 대략 1mm ≈ 1cm.
    # (예전엔 '1.0~5.0cm'를 매시간 3cm, '1cm 미만'을 0.5cm 로 더해서 큰 눈 때 두 배 가까이 부풀었음
    #  — 12/9 설악산: 기상청 시간별 적설 합 약 30cm 인데 +55cm 로 계산)
    if "미만" in v:
        lo, hi = 0.0, nums[0]
    elif len(nums) >= 2:
        lo, hi = nums[0], nums[1]
    elif "이상" in v:
        lo, hi = nums[0], nums[0] * 2
    else:
        return nums[0]                               # 정확한 값 (예: '1.6cm')
    p = pcp_to_mm(pcp) if pcp is not None else None
    if p and "미만" in v and "미만" in str(pcp):
        p = 0.3                                      # 눈·비 모두 '미만' → 기상청 화면의 '~0.5' 수준
    if p:                                            # 강수량이 있으면 그 값을 범위 안으로
        return min(max(p, lo), hi if "미만" not in v else hi * 0.9)
    return lo + (hi - lo) * (0.3 if "미만" in v else 0.25)   # 강수량이 없으면 범위 아래쪽 (과대 방지)


def pcp_to_mm(v):
    v = str(v).replace(" ", "")
    if not v or "없음" in v or v in ("-", "null", "0"):
        return 0.0
    if v in ("1", "2", "3"):                         # 연장기간 정성코드
        return {"1": 1.0, "2": 5.0, "3": 15.0}[v]
    nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", v)]
    if not nums:
        return 0.0
    if "미만" in v:
        return nums[0] / 2
    return sum(nums[:2]) / min(len(nums), 2)


FC_BASES = []      # 실제로 받아온 예보의 발표시각(화면 표시용)
MTN_RAW = {}       # 산악예보 원자료 (mountainNum → 발표시각·값) — snow_fcst.json 으로 공개해 hikes 상세 페이지가 API 를 다시 부르지 않고 씀


def latest_base(now, lag_min=10):
    """발표 후 약 10분 뒤부터 API로 받을 수 있음.
    (실행을 매 발표시각 15분에 하는 이유: 07분에 돌리면 그 시각 발표분이 아직 없어 3시간 전 발표분을 씀)"""
    base = now - timedelta(minutes=lag_min)
    while base.hour not in (2, 5, 8, 11, 14, 17, 20, 23):
        base -= timedelta(hours=1)
    return base


def items_from(txt):
    """응답에서 category/fcstDate/fcstTime/fcstValue 가진 항목만 추출 (JSON 구조가 달라도 동작)."""
    try:
        data = json.loads(txt)
    except ValueError:
        return []
    out, stack = [], [data]
    while stack:
        x = stack.pop()
        if isinstance(x, dict):
            if "category" in x and "fcstValue" in x:
                out.append(x)
            else:
                stack.extend(x.values())
        elif isinstance(x, list):
            stack.extend(x)
    return out


def to_series(items):
    """{category: {datetime: value}}"""
    ser = {}
    for it in items:
        d = it.get("fcstDate") or it.get("fcstBase")
        t = it.get("fcstTime")
        if not d or not t:
            continue
        when = datetime.strptime(f"{d}{int(t):04d}", "%Y%m%d%H%M").replace(tzinfo=KST)
        ser.setdefault(it["category"], {})[when] = it["fcstValue"]
    return ser


FC_RAW = {}        # 이번에 쓴 예보 원자료 (항목 이름 → 발표시각·값) — 다음 실행이 같은 발표분이면 다시 부르지 않음
_PREV_FC = None


def prev_fc():
    """지난 실행이 공개한 예보 원자료. 매시간 실행해도 새 발표분이 아니면 기상청을 부르지 않으려고."""
    global _PREV_FC
    if _PREV_FC is None:
        try:
            _PREV_FC = json.load(open(os.path.join(REPORT_DIR or ".", "snow_fcst.json"), encoding="utf-8")).get("fc") or {}
        except Exception:
            _PREV_FC = {}
        log(f"지난번 받은 예보 {len(_PREV_FC)}건 재사용 가능")
    return _PREV_FC


def fetch_fcst(label, path, params_of, key, keep=None):
    """가장 최근 발표분을 먼저 시도하고, 아직 안 나왔으면 직전 발표분(3시간 전)으로.
    같은 발표분을 지난 실행에서 이미 받았으면 API 를 부르지 않고 그 값을 씀."""
    base = latest_base(datetime.now(KST))
    txt = ""
    for b in (base, base - timedelta(hours=3)):
        bk = b.strftime("%Y%m%d%H")
        p = prev_fc().get(label)
        if p and p.get("base") == bk and all(x[1] for x in p.get("items", [])[:5]):
            items = [{"category": c, "fcstDate": d, "fcstTime": t, "fcstValue": v} for c, d, t, v in p["items"]]
            params_of(b)
        else:
            txt = hub_get(path, params_of(b), key)
            items = items_from(txt)
        if items:
            FC_RAW[label] = {"base": bk, "items": [[it.get("category"), it.get("fcstDate") or it.get("fcstBase"), it.get("fcstTime"), it.get("fcstValue")] for it in items]}
            FC_BASES.append(b.replace(minute=0, second=0, microsecond=0))
            if keep:
                keep(items)
            return to_series(items)
        log(f"  {label}: {b:%m-%d %H}시 발표분 없음, 직전 발표분 시도")
    log(f"  {label} 응답 해석 실패 {txt[:200]}")
    return to_series([])


def mountain_fcst(mnum, now, key):
    """산악예보(정상 기준). 응답: 일자별 SNO/PCP/TMP/POP/SKY …"""
    got = {}
    def params(b):
        got["b"] = b
        return {"mountainNum": mnum, "base_date": b.strftime("%Y%m%d"), "base_time": f"{b.hour:02d}00"}
    def keep(items):                                   # 원자료를 남김: {분류: {"YYYYMMDDHH": 값}}
        ser = {}
        for it in items:
            t = f"{it.get('fcstDate') or it.get('fcstBase')}{str(it.get('fcstTime', '0')).zfill(4)[:2]}"   # 산악예보는 날짜가 fcstBase 에 옴
            ser.setdefault(str(it.get("category")), {})[t] = it.get("fcstValue")
        if ser and got.get("b"):
            MTN_RAW[str(mnum)] = {"base": got["b"].strftime("%Y%m%d%H"), "ser": ser}
    return fetch_fcst(f"산악예보 mountainNum={mnum}", "typ08/getMountainWeather", params, key, keep)


def vilage_fcst(nx, ny, now, key):
    """단기예보(5km 격자) — 산악예보 지점이 없을 때 대안."""
    return fetch_fcst(f"단기예보 nx={nx},ny={ny}",
                      "typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst",
                      lambda b: {"pageNo": 1, "numOfRows": 2000, "dataType": "JSON",
                                 "base_date": b.strftime("%Y%m%d"), "base_time": f"{b.hour:02d}00",
                                 "nx": nx, "ny": ny}, key)


def summarize_fcst(ser, now, day):
    """예보 시계열 → 목표일(day) 판단용 요약. 1시간/3시간 간격이 섞여 있어도 시간 가중치로 계산."""
    sno, pcp = ser.get("SNO", {}), ser.get("PCP", {})
    tmp, pop = ser.get("TMP", {}), ser.get("POP", {})
    d9 = datetime(day.year, day.month, day.day, 9, tzinfo=KST)
    h0, h1 = d9 - timedelta(hours=1), d9 + timedelta(hours=6)          # 산행시간 08~15시
    times = sorted(set(sno) | set(pcp) | set(tmp))
    w = {t: (min(3, max(1, int((t - times[i - 1]).total_seconds() // 3600))) if i else 1)
         for i, t in enumerate(times)}                                  # 각 시점이 대표하는 시간 수
    t_of = lambda t: num(tmp.get(t))
    is_snow = lambda t: sno_to_cm(sno.get(t, 0)) > 0 or (pcp_to_mm(pcp.get(t, 0)) > 0 and t_of(t) is not None and t_of(t) <= 0)
    snow_to_d9 = sum(sno_to_cm(sno[t], w[t], pcp.get(t)) for t in sno if now < t <= d9)
    hike_t = [t for t in times if h0 <= t <= h1]
    hike_snow_h = sum(w[t] for t in hike_t if is_snow(t))
    hike_tmp = [t_of(t) for t in hike_t if t_of(t) is not None]
    melt_h = sum(w[t] for t in tmp if now < t <= d9 and (t_of(t) if t_of(t) is not None else -99) > 0)
    rain_mm = sum(pcp_to_mm(pcp[t]) * (w[t] if str(pcp[t]).strip() in ("1", "2", "3") else 1)
                  for t in pcp if now < t <= d9 and (t_of(t) if t_of(t) is not None else -99) > 0)
    return {
        "fcst_new_snow_to_day09_cm": round(snow_to_d9, 1),
        "hike_snow_hours": hike_snow_h,
        "hike_max_pop": max((num(pop.get(t)) or 0 for t in hike_t), default=0),
        "hike_tmp_min": min(hike_tmp) if hike_tmp else None,
        "hike_tmp_max": max(hike_tmp) if hike_tmp else None,
        "melt_hours_to_day09": melt_h,
        "rain_mm_to_day09": round(rain_mm, 1),
    }


# ── 정상 적설 누적 추정 (격자 관측이 정상 눈을 못 잡는 산 보완) ─────────────
# 500m 격자 적설은 주로 아래쪽 관측소 값을 이어 붙인 분석이라, 태백산처럼 정상·북사면에 남은 눈을 0 으로 보는 일이 있음.
# 그래서 지난 시간마다 '그 시각 직전에 나온 정상 예보'(산악예보, 없으면 단기예보)의 눈·비·기온을 장부(snowpack.json)에 모아
#   쌓임: 눈(cm) / 녹음: 영상 1℃·1시간마다 0.08cm, 영상에서 오는 비 1mm 마다 1cm / 다져짐: 시간당 0.25% (하루 약 6%, 새 눈이 2주쯤이면 절반 가까이로)
# 로 지금 남아 있을 눈을 계산하고, 격자 관측값과 비교해 큰 쪽을 '지금 적설'로 씀.
PACK_MELT, PACK_RAIN, PACK_SETTLE, PACK_AHEAD = 0.08, 1.0, 0.0025, 24


def pack_label(r):
    mnum = (r.get("mountainNum") or "").strip()
    if mnum:
        return f"산악예보 mountainNum={mnum}"
    if not r.get("lat"):
        return None
    nx, ny = latlon_to_grid(float(r["lat"]), float(r["lon"]))
    return f"단기예보 nx={nx},ny={ny}"


def pack_add(pack, fc):
    """예보 원자료(snow_fcst.json 의 fc) 하나를 장부에 넣음: 발표 뒤 24시간까지, 더 새 발표분이면 덮어씀."""
    for label, v in (fc or {}).items():
        base, rows = v.get("base") or "", {}
        if not base:
            continue
        b = datetime.strptime(base, "%Y%m%d%H")
        lim = (b + timedelta(hours=PACK_AHEAD)).strftime("%Y%m%d%H")
        for c, d, t, val in v.get("items") or []:
            if c in ("SNO", "PCP", "TMP") and d and t:
                k = f"{d}{str(t).zfill(4)[:2]}"
                if base < k <= lim:
                    rows.setdefault(k, {})[c] = val
        h = pack.setdefault(label, {})
        for k, x in rows.items():
            if k not in h or h[k][0] <= base:
                h[k] = [base, x.get("SNO", ""), x.get("PCP", ""), x.get("TMP", "")]


def pack_step(d, row):
    """한 시간 진행: 다져짐 → 눈 쌓임 → 영상이면 녹음(비는 눈이 안 올 때만)."""
    _, sno, pcp, tmp = row
    T, snow = num(tmp), sno_to_cm(sno, 1, pcp)
    d = d * (1 - PACK_SETTLE) + snow
    if T is not None and T > 0:
        d -= PACK_MELT * T + (0 if snow else PACK_RAIN * pcp_to_mm(pcp))
    return max(0.0, d)


def pack_depth(ent, now):
    """장부(정리된 적설 d·시각 t + 그 뒤 시간들)로 지금 남아 있을 눈(cm)."""
    nowk, d = now.strftime("%Y%m%d%H"), ent.get("d", 0.0)
    for k in sorted(ent.get("h", {})):
        if k > nowk:
            break
        d = pack_step(d, ent["h"][k])
    return round(d, 1)


def pack_update(path, fc, now):
    """장부에 이번 예보를 넣고, 6시간 넘게 지난 시간들은 적설 한 값(d)으로 접어 둠 (파일이 커지지 않게)."""
    try:
        pack = json.load(open(path, encoding="utf-8"))
    except Exception:
        pack = {}
    flat = {lb: e.get("h", {}) for lb, e in pack.items()}
    pack_add(flat, fc)
    cut = (now - timedelta(hours=6)).strftime("%Y%m%d%H")
    for lb, h in flat.items():
        e = pack.setdefault(lb, {"d": 0.0, "t": ""})
        for k in sorted(k for k in h if k <= cut):
            if k > e.get("t", ""):
                e["d"], e["t"] = pack_step(e.get("d", 0.0), h[k]), k
            del h[k]
        e["d"], e["h"] = round(e["d"], 2), h
    with open(path, "w", encoding="utf-8") as f:
        json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
    return pack

def target_hike_day(now):
    """산행 목표일: 평일엔 이번 토요일, 토요일 11시부터는 일요일,
    일요일 11시부터는 다음 주 토요일."""
    wd, h = now.weekday(), now.hour             # 월=0 … 토=5, 일=6
    if wd == 5:
        add = 0 if h < 11 else 1
    elif wd == 6:
        add = 0 if h < 11 else 6
    else:
        add = 5 - wd
    return (now + timedelta(days=add)).date()


def last_full_day(ser):
    """산행시간(15시)까지 예보가 있는 가장 늦은 날짜."""
    last = max((t for c in ser.values() for t in c), default=None)
    if last is None:
        return None
    d = last.date()
    return d if last.hour >= 15 else d - timedelta(days=1)



# ---------------------------------------------------------------- 설경 사진 (위키미디어 공용, 자유 라이선스)
COMMONS = "https://commons.wikimedia.org/w/api.php"
OK_LIC = ("CC BY", "CC0", "PUBLIC DOMAIN", "PD")


def _strip_tags(v):
    return re.sub(r"<[^>]+>", "", v or "").strip()


def commons_photo(name, photo_q):
    """photo_q: '검색어1|검색어2|…' (영문 로마자 등). 첫 검색어의 핵심 단어가 제목에 들어간
    자유 라이선스 jpg를 고른다. 실패하면 None(사진 없이 표시)."""
    queries = [q.strip() for q in (photo_q or "").split("|") if q.strip()]
    if not queries:
        return None
    rom = queries[0].split()[0].lower()                    # 첫 검색어의 첫 단어 = 산 이름(로마자)
    keys = [rom, name.split("(")[0]] + ([rom[:-3]] if rom.endswith("san") and len(rom) >= 8 else [])
    keys += [q.split()[0] for q in queries if re.search("[가-힣]", q)]  # 한글 검색어(노고단·곰배령 등)
    for q in queries:
        try:
            r = requests.get(COMMONS, timeout=(5, 10), headers={"User-Agent": f"snow-report/1.0 (github.com/{_REPO})"},
                             params={"action": "query", "format": "json", "generator": "search",
                                     "gsrsearch": f"{q} filetype:bitmap", "gsrnamespace": 6, "gsrlimit": 12,
                                     "prop": "imageinfo", "iiprop": "url|extmetadata|size", "iiurlwidth": 360,
                                     "iiextmetadatafilter": "LicenseShortName|Artist"})
            pages = sorted((r.json().get("query") or {}).get("pages", {}).values(), key=lambda x: x.get("index", 99))
        except Exception as e:
            log(f"  사진 검색 실패 {name}: {e}")
            continue
        for pg in pages:
            t = pg.get("title", "")
            ii = (pg.get("imageinfo") or [{}])[0]
            md = ii.get("extmetadata", {})
            lic = (md.get("LicenseShortName", {}).get("value") or "").upper()
            if not t.lower().endswith((".jpg", ".jpeg")) or not lic.startswith(OK_LIC):
                continue
            if not any(k.lower() in t.lower() for k in keys):
                continue
            if re.search(r"map|지도|logo|sign|안내", t, re.I):
                continue
            return {"src": ii.get("thumburl") or ii.get("url"), "page": ii.get("descriptionurl"),
                    "credit": _strip_tags(md.get("Artist", {}).get("value"))[:40],
                    "lic": md.get("LicenseShortName", {}).get("value", "")}
    log(f"  사진 없음: {name}")
    return None


# ---------------------------------------------------------------- 설경 사진 (한국관광공사 관광사진, 공공누리 1유형)
TOUR = "https://apis.data.go.kr/B551011/PhotoGalleryService1"
WINTER_WORDS = ("설경", "눈꽃", "상고대", "겨울", "설산", "눈")


TOUR_DOWN = False    # 관광공사 API가 응답하지 않으면 이번 실행에서는 더 묻지 않음


def _load_chosen():
    """사진 고르기 페이지에서 직접 고른 사진 (photos.json). 하나라도 있으면 자동 검색은 쓰지 않음."""
    try:
        return json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "photos.json"), encoding="utf-8")) or {}
    except Exception:
        return {}


CHOSEN = _load_chosen()


IMG_DIR = None        # 고른 사진을 저장할 폴더 (site/img). main에서 정함


def _slug(key):
    import hashlib
    return hashlib.md5(key.encode("utf-8")).hexdigest()[:10]


def find_file(path):
    """파일이 그 자리에 없으면 같은 폴더 아래(하위 폴더 포함)에서 같은 이름을 찾음.
    (GitHub에 폴더째 올리다 photos/photos/ 처럼 한 겹 더 들어가도 찾도록)"""
    if os.path.exists(path):
        return path
    top = os.path.dirname(path)
    base = os.path.basename(path)
    while top and not os.path.isdir(top):
        top = os.path.dirname(top)
    for root, _, files in os.walk(top or "."):
        if base in files:
            return os.path.join(root, base)
    return None


def chosen_photo(key):
    """photos.json 에서 고른 사진을 웹페이지 폴더(img/)에 저장하고 그 경로를 돌려줌.
    항목 형식: {"file": "위키미디어 파일 이름"} 또는 {"local": "photos/내사진.jpg", "credit": "직접 촬영"}"""
    e = CHOSEN.get(key)
    if not e or not IMG_DIR:
        return None
    os.makedirs(IMG_DIR, exist_ok=True)
    fn = f"{_slug(key)}.jpg"
    dst = os.path.join(IMG_DIR, fn)
    here = os.path.dirname(os.path.abspath(__file__))
    try:
        if e.get("local"):                                   # 직접 올린 사진
            import shutil
            src = find_file(os.path.join(here, e["local"]))
            if not src:
                raise FileNotFoundError(e["local"])
            shutil.copyfile(src, dst)
            return {"src": f"img/{fn}", "credit": e.get("credit", ""), "lic": e.get("lic", "")}
        title = e["file"]
        ck = "commons|" + title
        meta = CACHE["photo"].get(ck)
        if not meta:                                         # 촬영자·라이선스는 한 번만 조회해 캐시
            r = requests.get(COMMONS, timeout=(5, 15), headers={"User-Agent": f"snow-report/1.0 (github.com/{_REPO})"},
                             params={"action": "query", "format": "json", "titles": "File:" + title,
                                     "prop": "imageinfo", "iiprop": "url|extmetadata", "iiurlwidth": 900,
                                     "iiextmetadatafilter": "LicenseShortName|Artist"})
            pg = next(iter(r.json()["query"]["pages"].values()))
            ii = pg["imageinfo"][0]
            md = ii.get("extmetadata", {})
            meta = {"url": ii.get("thumburl") or ii["url"],
                    "credit": _strip_tags(md.get("Artist", {}).get("value"))[:40],
                    "lic": md.get("LicenseShortName", {}).get("value", "")}
            with CACHE_LOCK:
                CACHE["photo"][ck] = meta
        img = requests.get(meta["url"], timeout=(5, 30), headers={"User-Agent": "snow-report/1.0"})
        img.raise_for_status()
        with open(dst, "wb") as f:
            f.write(img.content)
        return {"src": f"img/{fn}", "credit": meta["credit"], "lic": meta["lic"]}
    except Exception as ex:
        log(f"  고른 사진 저장 실패 {key}: {str(ex)[:120]}")
        return None


def photo_for(name, photo_q=None, must=None, key=None):
    if (key or name) in CHOSEN:                      # 직접 고른 사진이 있으면 그것만
        return chosen_photo(key or name)
    """산 사진 1장 (캐시 → 관광공사 → 위키미디어). 찾은 사진은 14일, 못 찾은 결과는 1일 동안 다시 찾지 않음."""
    ck = name + ("|" + ",".join(must) if must else "")
    today = datetime.now(KST).date()
    c = CACHE["photo"].get(ck)
    if c:
        age = (today - datetime.strptime(c["t"], "%Y-%m-%d").date()).days
        if age < (14 if c["p"] else 1):
            return c["p"]
    p = tour_photo(name, os.environ.get("TOUR_API_KEY"), must) or commons_photo(name, photo_q)
    if p or not TOUR_DOWN:                 # 관광공사가 먹통이라 못 찾은 경우는 저장하지 않음
        with CACHE_LOCK:
            CACHE["photo"][ck] = {"p": p, "t": f"{today}"}
    return p if p else (c["p"] if c else None)


def tour_photo(name, key, must=None):
    """관광공사 관광사진 갤러리에서 산 이름으로 검색 → 겨울(12~2월)·설경 사진 우선.
    must: 사진 설명에 이 중 하나가 들어 있어야 함(같은 이름의 다른 지역 산 제외)."""
    global TOUR_DOWN
    if not key or TOUR_DOWN:
        return None
    from urllib.parse import unquote
    key = unquote(key.strip())            # 인코딩 키를 넣어도 동작하게
    base = name.split("(")[0]
    if "(" in name:                       # 지리산(노고단) → 노고단, 점봉산(곰배령) → 곰배령
        inner = name[name.index("(") + 1:-1]
        if inner not in ("천안",):
            base = inner
    best = None
    for kw in (f"{base} 설경", f"{base} 겨울", base):
        items = []
        for op in ("gallerySearchList1", "gallerySearchList2"):
            try:
                r = requests.get(f"{TOUR}/{op}", timeout=(5, 10), params={
                    "serviceKey": key, "MobileOS": "ETC", "MobileApp": "snowreport", "_type": "json",
                    "keyword": kw, "numOfRows": 50, "pageNo": 1, "arrange": "C"})
                if r.status_code == 404:
                    continue
                body = (r.json().get("response") or {}).get("body") or {}
                it = (body.get("items") or {}) if isinstance(body.get("items"), dict) else {}
                items = it.get("item") or []
                if isinstance(items, dict):
                    items = [items]
                break
            except Exception as e:
                log(f"  관광사진 검색 실패 {name} ({kw}): {str(e)[:120]}")
                if isinstance(e, requests.Timeout):
                    TOUR_DOWN = True
                    log("  관광공사 API 응답이 없어 이번 실행에서는 관광사진을 건너뜀")
                    return None
                items = []
        for x in items:
            url = (x.get("galWebImageUrl") or "").replace("http://", "https://")
            txt = " ".join(str(x.get(k) or "") for k in ("galTitle", "galSearchKeyword", "galPhotographyLocation"))
            if not url or base not in txt:
                continue
            if base == "광덕산" and not any(w in txt for w in ("천안", "아산")):
                continue                  # 강원·경기 광덕산 사진 제외
            if must and not any(w in txt for w in must):
                continue
            month = str(x.get("galPhotographyMonth") or "")[-2:]
            score = (2 if month in ("12", "01", "02") else 0) + (2 if any(w in txt for w in WINTER_WORDS) else 0)
            if best is None or score > best[0]:
                best = (score, {"src": url, "page": "https://conlab.visitkorea.or.kr",
                                "credit": f"한국관광공사 {x.get('galPhotographer') or ''}".strip()[:40],
                                "lic": "공공누리 1유형"})
        if best and best[0] >= 2:
            break
    return best[1] if best else None



def next_slot(now, schedule):
    slots = sorted(tuple(map(int, x.split(":"))) for x in schedule.split(","))
    cands = [datetime(now.year, now.month, now.day, h, m, tzinfo=KST) + timedelta(days=d)
             for d in (0, 1) for h, m in slots]
    return min(t for t in cands if t > now)


# ---------------------------------------------------------------- 결과 (snow.json)
_PAGES = None


_MTS = None
# 상세 페이지(m/mountains.json)가 없는 설산 후보의 통제 기간 (국립공원이 아니라 실시간 통제 목록에도 없음)
EXTRA_CTRL = {
    # 점봉산·곰배령은 설악산국립공원(남설악) 안이라 공단의 '설악산' 통제 정보를 같이 봄
    "점봉산(곰배령)": {"url": "https://m.knps.or.kr/main/ctrlDtl.do?rstId=0008", "sub": "점봉산 → 곰배령",
                     "closed": [["2026-11-01", "2026-12-15", "산림청 가을 산불조심기간 입산통제 (곰배령 탐방 중단)"],
                                ["2027-03-01", "2027-05-15", "봄 산불조심기간 입산통제 예상 — 숲나들e 공지 확인"]]},
}
_LIVE = None
SPECIAL = re.compile(r"(대설|호우|강풍|태풍|한파)\S*\s*(경보|주의보|특보)")


def _pts(route):
    return [re.sub(r"\(.*?\)|원점회귀|왕복|환종주|탐방지원센터|입구|정상|광장", "", t).strip() for t in re.split(r"→", route or "")]


def seg_hit(text, route):
    """통제 글에 'A~B' 구간이 있고 계획 경로가 A와 B를 모두 지나면 True(그 구간을 걷는 것으로 봄).
    봉우리 하나만 나오거나('문수봉 쪽'), 구간이 경로와 안 겹치면 None — 다른 길로 갈 수 있으니 직접 확인"""
    pts = [t for t in _pts(route) if len(t) >= 2]
    near = lambda w: any(w in t or t in w for t in pts)
    for a, b in re.findall(r"([가-힣0-9]{2,})\s*[~∼]\s*([가-힣0-9]{2,})", text or ""):
        if near(a) and near(b):
            return True
    return None


def ctrl_block(name, day=None):
    """산행일에 계획 경로로 못 가는 산이면 그 사유 ({st, why, t}), 갈 수 있으면 None.
    - 국립공원공단 실시간 통제(ctrl_live.json): 전면통제
    - 대설·호우 등 특보로 부분통제: 계획 경로가 통제 구간에 들 때만
        (mountains.json ctrl.wx_closed 가 있으면 그 값, 없으면 공고 '통제구간'의 A~B 구간을 계획 경로가 지나는지)
    - 봄·가을 산불조심기간에 계획 경로가 통제된다고 확인된 기간(ctrl.closed), 일부 구간 통제(ctrl.partial) 중 계획 경로가 든 것"""
    global _MTS, _LIVE
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    if _MTS is None:
        try:
            _MTS = {m["csv"]: m for m in json.load(open(os.path.join(root, "m", "mountains.json"), encoding="utf-8"))["mountains"] if m.get("csv")}
        except (OSError, ValueError, KeyError):
            _MTS = {}
        try:
            _LIVE = json.load(open(os.path.join(root, "ctrl_live.json"), encoding="utf-8")).get("parks", {})
        except (OSError, ValueError):
            _LIVE = {}
    c = (_MTS.get(name) or {}).get("ctrl") or EXTRA_CTRL.get(name) or {}
    if c.get("from"):                                  # 다른 산 통제 정보를 그대로 씀 (점봉산 → 설악산)
        src = next((m.get("ctrl") or {} for m in _MTS.values() if m.get("slug") == c["from"]), {})
        c = dict(src, note=c.get("note") or src.get("note"))
    rid = re.search(r"rstId=(\d+)", c.get("url", ""))
    lv = _LIVE.get(rid.group(1)) if rid else None
    # 지금의 특보 통제는 산행일이 일주일 안일 때만 (그보다 먼 날엔 풀릴 가능성이 커서 — 카드 표시와 같은 기준)
    if lv and day and (datetime.strptime(day, "%Y-%m-%d").date() - datetime.now(KST).date()).days > 7:
        lv = None
    if lv:
        why = lv.get("reason", "")
        if lv.get("status") == "전면통제":
            return {"st": "전면통제", "why": why, "t": lv.get("time", "")}
        if lv.get("status") == "부분통제" and "해제" not in why and (SPECIAL.search(why) or "산불" in why):
            m = _MTS.get(name) or {}
            hit = c.get("wx_closed")
            if hit is None:
                hit = seg_hit(lv.get("area", ""), m.get("sub") or c.get("sub", ""))
            if hit:
                return {"st": "부분통제", "why": why + " — 계획 경로가 통제 구간에 들어요", "t": lv.get("time", "")}
    if day:
        for a, b, *t in c.get("closed", []):
            if a <= day <= b:
                return {"st": "산불통제", "why": f"{a[5:].replace('-', '/')}~{b[5:].replace('-', '/')} " + (t[0] if t else "계획 경로 통제")}
        # 산불조심기간 일부 구간 통제(ctrl.partial): 안내 글의 A~B 구간을 계획 경로가 지나면 뺌. 모르면 후보로 두고 카드에 '직접 확인'
        route = (_MTS.get(name) or {}).get("sub") or c.get("sub", "")
        for a, b, *t in c.get("partial", []):
            if a <= day <= b and t and seg_hit(t[0], route):
                return {"st": "산불통제", "why": f"{a[5:].replace('-', '/')}~{b[5:].replace('-', '/')} {t[0]} — 계획 경로가 통제 구간에 들어요"}
    return None


def next_plan(today):
    """가장 가까운 산행 계획일 (오늘 포함). hikes.json + 웹 앱에서 고른 날(picks, 레옹 별도 일정 제외).
    취소한 날은 picks 에서 빠지므로 자연히 제외. 못 받으면 None (예전처럼 이번 토요일 기준)."""
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    t = f"{today}"
    try:
        picks = {}
        api = json.load(open(os.path.join(root, "schedule.json"), encoding="utf-8")).get("form", {}).get("api")
        if api:
            picks = requests.get(api, timeout=(10, 30)).json().get("picks") or {}
        days = {d for d, p in picks.items() if d >= t and p and p.get("slug") and p["slug"] != "personal"}
        days |= {h["date"] for h in json.load(open(os.path.join(root, "hikes.json"), encoding="utf-8"))
                 if h.get("date", "") >= t and not picks.get(h["date"])}
    except Exception as e:                          # 못 받아도 순위는 계속 (토요일 기준)
        log(f"산행 계획일을 못 받음 ({type(e).__name__}) → 이번 토요일 기준")
        return None
    return datetime.strptime(min(days), "%Y-%m-%d").date() if days else None


def page_slug(name):
    """설산 후보 이름 → 계획 상세 페이지 slug (m/mountains.json 의 csv). 못 찾으면 빈 값."""
    global _PAGES
    if _PAGES is None:
        try:
            loc = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "m", "mountains.json")
            _PAGES = {m["csv"]: m["slug"] for m in json.load(open(loc, encoding="utf-8"))["mountains"] if m.get("csv")}
        except (OSError, ValueError, KeyError):
            _PAGES = {}
    return _PAGES.get(name, "")


def main():
    global DEBUG, LOGFILE, IMG_DIR, REPORT_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default="top20_snow_mountains.csv")
    ap.add_argument("--report-dir", default="snow", help="snow.json · snow_fcst.json · cache.json · img/ 를 둘 폴더")
    ap.add_argument("--only", help="쉼표로 구분한 산 이름만 처리")
    ap.add_argument("--debug", action="store_true", help="API 응답 원문 일부를 snow_debug.txt 에 기록")
    ap.add_argument("--skip-obs", action="store_true", help="적설 관측(500m 격자) 조회 생략, 예보만")
    ap.add_argument("--day", default="auto",
                    help="목표일: auto(토요일 예보가 있으면 토요일, 없으면 예보가 있는 마지막 날), sat, 또는 YYYY-MM-DD")
    ap.add_argument("--schedule", default=",".join(f"{h:02d}:16" for h in range(24)),
                    help="자동 실행 시각(KST). 화면의 '다음 업데이트' 표시에 사용")
    a = ap.parse_args()
    DEBUG = a.debug
    if a.debug:
        LOGFILE = "snow_debug.txt"
        open(LOGFILE, "w", encoding="utf-8").close()
        log(f"디버그 기록 시작: {datetime.now(KST):%Y-%m-%d %H:%M}")

    with open(a.csv, encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    if a.only:
        names = {s.strip() for s in a.only.split(",")}
        rows = [r for r in rows if r["name"] in names]

    key = os.environ.get("KMA_AUTH_KEY")
    if not key:
        sys.exit("환경변수 KMA_AUTH_KEY 가 없습니다.")

    now = datetime.now(KST)
    obs_tm = (now - timedelta(minutes=40)).replace(second=0, microsecond=0)
    obs_tm = obs_tm.replace(minute=0 if obs_tm.minute < 30 else 30)
    sat = target_hike_day(now)
    midnights = [datetime(now.year, now.month, now.day, tzinfo=KST) - timedelta(days=i) for i in range(7)]

    os.makedirs(a.report_dir, exist_ok=True)
    IMG_DIR = os.path.join(a.report_dir, "img")
    REPORT_DIR = a.report_dir
    # 1단계: 산별로 관측·예보 수집 (여러 산을 동시에)
    load_cache(os.path.join(a.report_dir, "cache.json"))
    t_start = time.time()

    def collect(i_r):
        i, r = i_r
        if not r["lat"]:
            log(f"[{i}/{len(rows)}] {r['name']}: 좌표 없음, 건너뜀")
            return None
        lat, lon = float(r["lat"]), float(r["lon"])
        log(f"[{i}/{len(rows)}] {r['name']}")
        # ① 관측: 지금 쌓인 눈 + 최근 7일 신적설 (500m 격자 분석, 지난 날짜는 캐시)
        if a.skip_obs:
            cur, daily = None, [None] * 7
        else:
            cur = grid_obs(lat, lon, obs_tm, ["sd_tot"], key)["sd_tot"]
            daily = [grid_obs(lat, lon, m, ["sd_24h"], key, cache=True)["sd_24h"] for m in midnights]
        week = sum(v for v in daily if v is not None) if any(v is not None for v in daily) else None
        # ② 예보: 산악예보(정상) 우선, 없으면 단기예보
        mnum = r.get("mountainNum", "").strip()
        if mnum:
            ser, src = mountain_fcst(mnum, now, key), f"산악예보#{mnum}"
            if mnum in MTN_RAW:
                MTN_RAW[mnum].update(mtId=r.get("mtId", ""), name=r["name"])
        else:
            nx, ny = latlon_to_grid(lat, lon)
            ser, src = vilage_fcst(nx, ny, now, key), f"단기예보({nx},{ny})"
        return (r, mnum, src, cur, week, ser)

    prev_fc()                                          # 지난번 예보를 먼저 한 번만 받아 둠 (여러 산을 동시에 조회하기 전에)
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        collected = [c for c in ex.map(collect, enumerate(rows, 1)) if c]
        photos = dict(zip([c[0]["name"] for c in collected],
                          ex.map(lambda c: photo_for(c[0]["name"], c[0].get("photo_q")), collected)))
    log(f"자료 수집 {time.time() - t_start:.0f}초")
    reused = sum(1 for k, v in FC_RAW.items() if (prev_fc().get(k) or {}).get("base") == v["base"])
    log(f"예보 {len(FC_RAW)}건 중 {reused}건은 지난번 받은 같은 발표분을 다시 씀 (기상청 호출 없음)")
    if MTN_RAW or FC_RAW:                      # 받은 산악예보를 그대로 공개 (hikes 상세 페이지 날씨용, API 추가 호출 없음)
        with open(os.path.join(a.report_dir, "snow_fcst.json"), "w", encoding="utf-8") as f:
            json.dump({"generated": now.strftime("%Y-%m-%d %H:%M"), "mtn": MTN_RAW, "fc": FC_RAW}, f, ensure_ascii=False, separators=(",", ":"))
        log(f"산악예보 원자료 공개: snow_fcst.json ({len(MTN_RAW)}곳)")
    pack = pack_update(os.path.join(a.report_dir, "snowpack.json"), FC_RAW, now) if FC_RAW else {}

    # 2단계: 목표일 결정 (모든 산에 공통 적용)
    # 산악예보가 있는 산 기준으로 목표일을 정함(단기예보 대체 산이 범위를 줄이지 않게)
    base_set = [c for c in collected if c[1]] or collected
    covers = [d for d in (last_full_day(c[5]) for c in base_set) if d]
    max_day = min(covers) if covers else now.date()
    if a.day == "sat":
        day = sat
    elif a.day == "auto":
        day = sat if sat <= max_day else max_day
        plan = next_plan(now.date())
        if plan:                                   # 가장 가까운 산행 계획일 기준 (예보가 거기까지 없으면 예보가 있는 마지막 날 눈으로)
            day = min(plan, max_day)
            log(f"가장 가까운 산행 계획일 {plan} → 순위 기준일 {day} (예보가 산행일까지 오면 산행일)")
    else:
        day = datetime.strptime(a.day, "%Y-%m-%d").date()
    if day > max_day:
        log(f"※ {day} 은(는) 아직 예보 범위 밖입니다(산행시간까지 예보가 있는 마지막 날: {max_day}).")
    if day < now.date():
        day = now.date()
    wk = "월화수목금토일"[day.weekday()]
    plan = plan if a.day == "auto" and plan else day
    note = ("" if day == sat else f"  ※ {'월화수목금토일'[sat.weekday()]}요일({sat}) 예보 전이라 예보가 있는 마지막 날 기준") if plan == day \
        else f"  ※ 산행일({plan:%m/%d}) 예보 전이라 예보가 있는 마지막 날({day:%m/%d}) 기준 (눈·통제 모두)"

    # 3단계: 점수 계산
    results = []
    for r, mnum, src, cur, week, ser in collected:
        f = summarize_fcst(ser, now, day)
        grid, pk = cur, pack_depth(pack.get(pack_label(r)) or {}, now) if pack.get(pack_label(r)) else None
        if pk is not None and pk > (cur or 0):           # 격자보다 정상 누적 추정이 많으면 그 값 (격자는 아래쪽 관측소 위주)
            cur = pk
        est = None if cur is None else max(0.0, cur + f["fcst_new_snow_to_day09_cm"])
        # 점수: 목표일 아침 예상 적설 − 녹을 위험 − 산행 중 눈·강수확률 감점
        # (적설 관측을 못 받은 산은 예보만으로 계산하고 '관측없음' 표시)
        base = est if est is not None else f["fcst_new_snow_to_day09_cm"]
        # 녹을 위험 감점은 '녹을 눈'이 있을 때만, 그리고 그 양을 넘지 않게
        penalty = min(base, 0.5 * f["melt_hours_to_day09"] + 2 * f["rain_mm_to_day09"])
        # 산행 당일(08~15시)에는 눈·비가 안 오는 날이 좋음 → 눈 오는 시간·강수확률은 감점
        score = (base - penalty + 0.3 * (week or 0)
                 - 1.5 * f["hike_snow_hours"] - 0.05 * (f["hike_max_pop"] or 0))
        results.append({
            "name": r["name"], "fcst_source": src,
            "mtId": (r.get("mtId") or "").strip(),
            "route": (r.get("route") or "").strip(),
            "photo": photos.get(r["name"]),
            "extra_url": (r.get("extra_url") or "").strip(),
            "extra_label": (r.get("extra_label") or "").strip(),
            "extra_note": (r.get("extra_note") or "").strip(),
            "snow_depth_now_cm": cur,
            "snow_depth_grid_cm": grid, "snow_depth_pack_cm": pk,
            "depth_src": "누적" if pk is not None and cur == pk and pk > (grid or 0) else "격자",
            "new_snow_7d_cm": None if week is None else round(week, 1),
            **f,
            "est_depth_day09_cm": None if est is None else round(est, 1),
            "score": round(score, 1),
            "obs_ok": "Y" if cur is not None else "관측없음",
        })

    if not results:
        sys.exit("결과가 없습니다. snow_debug.txt 를 확인하세요.")
    rank = sorted(results, key=lambda x: x["score"] if x["score"] is not None else -999, reverse=True)
    # 대설특보 등으로 통제 중인 산은 맨 앞에 따로(순위 없음), 그 아래 산행 가능한 산만 1위부터
    for x in rank:
        x["ctrl"] = ctrl_block(x["name"], f"{day}")       # 통제(산불조심기간·특보)도 순위 기준일(예보가 있는 날)로
    shut, rank = [x for x in rank if x["ctrl"]], [x for x in rank if not x["ctrl"]]
    fc_base = min(FC_BASES) if FC_BASES else latest_base(now)
    next_up = next_slot(now, a.schedule)
    # 메인 페이지 '설산' 탭·상세 페이지 설산 점수·카드 설산점수가 함께 쓰는 결과 (화면은 메인 페이지가 그림)
    out = {"day": f"{day}", "plan": f"{plan}", "wk": wk, "note": note.strip(), "fc_base": f"{fc_base:%Y-%m-%d %H}",
           "obs_time": f"{obs_tm:%Y-%m-%d %H:%M}", "generated": f"{now:%Y-%m-%d %H:%M}", "next": f"{next_up:%Y-%m-%d %H:%M}",
           "items": [{k: v for k, v in dict(x, page=page_slug(x["name"])).items() if v not in ("", None)} for x in shut]
                  + [{k: v for k, v in dict(x, page=page_slug(x["name"]), rank=i).items() if v not in ("", None)}
                     for i, x in enumerate(rank, 1)]}
    with open(os.path.join(a.report_dir, "snow.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    save_cache(os.path.join(a.report_dir, "cache.json"))
    log(f"{day}({wk}) 설산 순위 {len(rank)}곳 저장 (통제 {len(shut)}곳 따로): "
        + (f"1위 {rank[0]['name']} {rank[0]['score']}점" if rank else "산행 가능한 곳 없음") + note)


if __name__ == "__main__":
    main()
