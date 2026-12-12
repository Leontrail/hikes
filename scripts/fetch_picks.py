"""웹 앱(Apps Script)에 저장된 일정 사본을 picks.json 으로 저장
회사 망처럼 script.google.com 이 막힌 곳에서도 사이트가 일정·참석 인원·공지를 보여 주도록 (보기 전용, 최대 1시간 늦음)
함께하기 신청한 사람 이름은 저장소에 남기지 않고 인원 수만 저장"""
import json, os, sys, datetime as dt
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
api = (json.load(open(os.path.join(ROOT, "schedule.json"), encoding="utf-8")).get("form") or {}).get("api")
if not api:
    sys.exit("schedule.json 에 form.api 가 없어요")
r = requests.get(api, timeout=60)
r.raise_for_status()
j = r.json()
if not j.get("ok"):
    sys.exit("웹 앱 응답이 ok 가 아니에요")
snap = {
    "picks": j.get("picks") or {},
    "notice": j.get("notice"),
    "dates": [{"date": d["date"], "title": d.get("title", ""), "goCount": d.get("goCount", 0), "carCount": d.get("carCount", 0)} for d in j.get("dates", [])],
}
out = os.path.join(ROOT, "picks.json")
try:
    old = json.load(open(out, encoding="utf-8"))
except Exception:
    old = {}
if {k: old.get(k) for k in snap} == snap:
    print("바뀐 일정 없음")
    sys.exit(0)
snap["updated"] = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).strftime("%Y-%m-%d %H:%M")
json.dump(snap, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("picks.json 저장:", len(snap["picks"]), "개 날짜")
