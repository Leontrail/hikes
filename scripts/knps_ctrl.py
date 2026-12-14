"""국립공원공단 탐방통제정보(실시간) → ctrl_live.json

m/mountains.json 의 ctrl.url 이 국립공원공단(rstId=…)인 공원만 모아서,
  1) 목록 페이지 한 번으로 공원별 상황(정상/부분통제/전면통제)과 기준시간을 받고
  2) 상황이 '정상'이 아니고 기준시간이 지난번과 달라진 공원만 상세 페이지에서 통제사유를 받음.
대설·호우 특보로 갑자기 통제되면 매시간 실행에서 바로 반영돼요 (기상청 API 사용 없음).
"""
import html, json, re, sys
from datetime import datetime, timedelta, timezone

import requests

KST = timezone(timedelta(hours=9))
LIST = "https://m.knps.or.kr/main/menuctrl.do?menuNo=20"
DTL = "https://m.knps.or.kr/main/ctrlDtl.do?rstId={}"
OUT = "ctrl_live.json"
UA = {"User-Agent": "Mozilla/5.0 (hikes trail-closure check; github.com/leontrail/hikes)"}


def get(url):
    for i in range(3):
        try:
            r = requests.get(url, headers=UA, timeout=(10, 30))
            if r.ok and r.text:
                r.encoding = r.apparent_encoding if not r.encoding or r.encoding.lower() == "iso-8859-1" else r.encoding
                return r.text
        except requests.RequestException as e:
            print(f"  {url} 요청 오류({i + 1}/3): {type(e).__name__}")
    return ""


def text(s):
    s = re.sub(r"<br\s*/?>|</p>", "\n", s, flags=re.I)
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()


def main():
    mts = json.load(open("m/mountains.json", encoding="utf-8"))["mountains"]
    want = {m["ctrl"]["url"].split("rstId=")[1][:4] for m in mts
            if "rstId=" in ((m.get("ctrl") or {}).get("url") or "")}
    try:
        old = json.load(open(OUT, encoding="utf-8"))
    except (OSError, ValueError):
        old = {"parks": {}}
    page = get(LIST)
    # 칸 안에 <span> 등이 있어도 되게: 공원 링크 뒤의 두 칸(상황·기준시간)을 태그 빼고 읽음
    rows = []
    for m in re.finditer(r'ctrlDtl\.do\?rstId=(\d+)[^>]*>(.*?)</a>(.*?)</tr>', page, re.S):
        tds = [text(x) for x in re.findall(r"<td[^>]*>(.*?)</td>", m.group(3), re.S)]
        if len(tds) >= 2:
            rows.append((m.group(1), text(m.group(2)), tds[-2], tds[-1]))
    if not rows:
        i = page.find("rstId")
        print(f"국립공원공단 통제정보 목록을 못 읽음 (받은 글자 {len(page)}) → 지난번 값 유지")
        print("  " + re.sub(r"\s+", " ", page[max(0, i - 300):i + 600] if i >= 0 else page[:600]))
        return 0
    parks = {}
    for rid, name, st, tm in rows:
        if rid not in want:
            continue
        p = {"name": name, "status": st, "time": tm}
        prev = old.get("parks", {}).get(rid, {})
        if st != "정상":
            if prev.get("time") == tm and prev.get("status") == st and prev.get("reason") and "area" in prev:
                p["reason"], p["area"] = prev["reason"], prev["area"]
            else:
                d = get(DTL.format(rid))
                m = re.search(r"통제사유\s*</th>\s*<td[^>]*>(.*?)</td>", d, re.S)
                if m:
                    p["reason"] = re.sub(r"\s+", " ", text(m.group(1)))[:160]
                # '통제사유' 칸을 비워 두고 본문에만 적는 경우가 있음 (예: 설악산 '■ 변경사유: 대설경보 발표(속초, 고성 산지)')
                if not p.get("reason"):
                    body = text(d)
                    r = re.search(r"(?:변경|통제)\s*사유\s*[:：]\s*([^\n■]+)", body) or re.search(r"([^\n.]{2,40}에 따른 탐방로[^\n.]{0,30})", body)
                    if r:
                        p["reason"] = f"[{name}] " + re.sub(r"\s+", " ", r.group(1)).strip(" -·")[:140]
                if not p.get("reason") and prev.get("reason") and prev.get("time") == tm:
                    p["reason"] = prev["reason"]                     # 그래도 없으면 같은 발표의 예전 사유
                # 본문의 '통제구간: …' (설산 순위에서 계획 경로가 통제 구간에 드는지 볼 때 씀. 지도로만 알리면 비어 있음)
                a = re.search(r"통제\s*구간\s*[:：]?\s*([^\n□]+)", text(d))
                p["area"] = re.sub(r"\s+", " ", a.group(1)).strip()[:300] if a else ""
        parks[rid] = p
        print(f"  {rid} {name}: {st} ({tm}) {p.get('reason', '')}")
    out = {"source": LIST, "checked": datetime.now(KST).strftime("%Y-%m-%d %H:%M"), "parks": parks}
    # 상황이 그대로면 확인 시각만 바뀌므로, 커밋이 매시간 쌓이지 않게 내용이 바뀐 때만 저장
    if {k: v for k, v in old.get("parks", {}).items()} == parks and old.get("checked", "")[:10] == out["checked"][:10]:
        print("통제 상황 변화 없음")
        return 0
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{OUT} 저장 ({len(parks)}곳)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
