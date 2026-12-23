#!/usr/bin/env python3
"""Cloud-side 72h meme pool updater. No login, no local machine needed."""

import html
import http.cookiejar
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
FEED = ROOT / "data" / "feed.json"
CLOUD_SEEN = ROOT / "data" / "cloud_seen.json"
TZ = ZoneInfo("Asia/Shanghai")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
MAX_NEW = 40


def clean_text(value):
    value = re.sub(r"<[^>]+>", "", value or "")
    return html.unescape(value).replace("\u200b", "").strip()


def short_title(text, fallback=""):
    text = clean_text(text) or fallback
    if len(text) <= 44:
        return text
    first = re.split(r"(?<=[？?!！。])", text)[0].strip()
    return first if len(first) <= 44 else first[:44].rstrip("，。；; ") + "…"


def fetch(url, opener=None, headers=None, timeout=30):
    har = {"User-Agent": UA, "Accept-Encoding": "identity"}
    if headers:
        har.update(headers)
    req = urllib.request.Request(url, headers=har)
    if opener is None:
        res = urllib.request.urlopen(req, timeout=timeout)
    else:
        res = opener.open(req, timeout=timeout)
    with res:
        return res.read().decode("utf-8", errors="replace")


def search_url(title):
    return "https://www.douyin.com/search/" + urllib.parse.quote(title, safe="")


def source_item(item_id, title, date_iso, date_text, summary, origin, usage, why,
                tags, sources, sort_ts):
    return {
        "id": item_id, "title": title, "status": "fresh",
        "first_seen": date_iso, "first_seen_text": date_text,
        "added_at": None,  # filled into each run's now
        "summary": summary, "origin": origin, "usage": usage, "why": why,
        "confidence": "high", "tags": tags, "aliases": [], "sources": sources,
        "_sort_ts": sort_ts,
    }


def parse_relative(text):
    """Return approximate age in days for gengwh's 1天前 style, or None."""
    m = re.search(r"(\d+)\s*天前", text or "")
    if m:
        return int(m.group(1))
    if "小时前" in (text or "") or "分钟前" in (text or "") or "刚刚" in (text or ""):
        return 0
    return None


def fetch_gengwh(now):
    out = []
    full = fetch("https://www.gengwh.com/")
    card_re = re.compile(
        r'<div class="post-card">.*?href="/read/(\d+)"[^>]*>(.*?)</a>.*?'
        r'<div class="card-excerpt">(.*?)</div>.*?<div class="card-meta">(.*?)</div>',
        re.S,
    )
    for m in card_re.finditer(full):
        read_id, title_raw, excerpt_raw, meta = m.groups()
        title = clean_text(title_raw)
        excerpt = clean_text(excerpt_raw)
        rel = re.search(r"📅\s*([^<]+)", meta)
        rel_text = clean_text(rel.group(1)) if rel else ""
        days = parse_relative(rel_text)
        if days is None or days > 3:
            continue
        date = (now - timedelta(days=days)).date().isoformat()
        summary = excerpt[:180] if len(excerpt) > 180 else excerpt
        item = source_item(
            "gengwh-" + read_id, title, date, "梗百科 · " + (rel_text or "新词条"),
            summary, "梗百科「今日新梗」新收录词条，原文：" + excerpt[:120],
            "在评论区接「" + short_title(title) + "」，或者看词条里的用法。",
            "来自梗百科今日新梗的新词条；先看原词条判断是否对味，没意思就换一批。",
            ["梗百科", "新词条"],
            [
                {"label": "梗百科 · 词条", "url": "https://www.gengwh.com/read/" + read_id},
                {"label": "抖音搜索 · " + title, "url": search_url(title)},
            ],
            int(time.time()) - days * 86400,
        )
        out.append(item)
    print("gengwh candidates:", len(out))
    return out


def fetch_bilibili(now):
    out = []
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    try:
        fetch("https://www.bilibili.com/", opener=opener)
    except Exception as exc:
        print("bilibili homepage failed:", exc)
        return out
    cutoff = now.timestamp() - 72 * 3600
    tried = set()
    for q in ["梗指南", "是什么梗", "梗百科"]:
        url = ("https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword="
               + urllib.parse.quote(q) + "&order=pubdate&page=1")
        try:
            raw = fetch(url, opener=opener, headers={
                "Referer": "https://search.bilibili.com/",
                "Accept": "application/json, text/plain, */*",
            })
            data = json.loads(raw)
            if data.get("code") != 0:
                print("bilibili", q, "code", data.get("code"), data.get("message"))
                continue
            rows = (data.get("data") or {}).get("result") or []
            print("bilibili", q, "results", len(rows))
            for v in rows:
                bvid = v.get("bvid", "")
                pub = int(v.get("pubdate") or 0)
                if not bvid or pub < cutoff or bvid in tried:
                    continue
                tried.add(bvid)
                raw_title = clean_text(v.get("title", ""))
                if not any(k in raw_title for k in ("什么梗", "梗指南", "梗百科")):
                    continue
                raw_title = raw_title.replace("【梗指南】", "").strip()
                title = short_title(raw_title)
                desc = clean_text(v.get("description", ""))
                if not desc or desc == "-":
                    desc = raw_title
                dt = datetime.fromtimestamp(pub, TZ)
                summary = (desc[:180] if len(desc) > 180 else desc) or raw_title
                item = source_item(
                    "bili-" + bvid, title, dt.date().isoformat(),
                    "B站 · " + clean_text(v.get("author", "UP主")) + " · "
                    + f"{dt.month}月{dt.day}日 {dt:%H:%M}",
                    summary,
                    "B站「梗指南 / 是什么梗」近期视频，原标题：" + raw_title,
                    "在评论区接「" + title + "」，或者去看原视频的完整解释。",
                    "来自 B 站的 72 小时内梗指南视频；先看原片判断笑点，没意思就换一批。",
                    ["B站", "梗指南"],
                    [
                        {"label": "B站 · 原视频", "url": "https://www.bilibili.com/video/" + bvid},
                        {"label": "B站搜索 · " + title, "url": "https://search.bilibili.com/all?keyword=" + urllib.parse.quote(title)},
                    ],
                    pub,
                )
                out.append(item)
        except Exception as exc:
            print("bilibili", q, "failed:", exc)
    print("bilibili candidates:", len(out))
    return out


def main():
    now = datetime.now(TZ)
    now_iso = now.isoformat(timespec="seconds")
    feed = json.loads(FEED.read_text(encoding="utf-8"))
    channel = feed["channels"][0]
    current = channel.get("items", [])

    # prune anything older than 72h (date-level conservatively using local date + noon)
    cutoff = now - timedelta(hours=72)
    kept = []
    for item in current:
        try:
            d = datetime.fromisoformat(item["first_seen"] + "T12:00:00+08:00")
            if d >= cutoff:
                kept.append(item)
        except Exception:
            pass
    print("kept after 72h prune:", len(kept), "of", len(current))

    seen_ids = {x["id"] for x in kept}
    seen_titles = {clean_text(x["title"]).lower() for x in kept}
    cloud_seen = {"seen_ids": [], "seen_titles": []}
    if CLOUD_SEEN.exists():
        try:
            cloud_seen = json.loads(CLOUD_SEEN.read_text(encoding="utf-8"))
        except Exception:
            pass
    all_seen_ids = set(cloud_seen.get("seen_ids", [])) | seen_ids
    all_seen_titles = {t.lower() for t in cloud_seen.get("seen_titles", [])} | seen_titles

    # 梗百科「今日新梗」常把旧词刚补进百科（如废话文学/饮茶先啊），时效噪音太大，云端暂不使用。
    candidates = []
    try:
        candidates.extend(fetch_bilibili(now))
    except Exception as exc:
        print("fetch_bilibili failed:", exc)

    candidates.sort(key=lambda x: x.get("_sort_ts", 0), reverse=True)
    fresh = []
    for c in candidates:
        norm = clean_text(c["title"]).lower()
        if c["id"] in all_seen_ids or norm in all_seen_titles:
            continue
        fresh.append(c)
        all_seen_ids.add(c["id"])
        all_seen_titles.add(norm)
        if len(fresh) >= MAX_NEW:
            break
    for c in fresh:
        c["added_at"] = now_iso
        c.pop("_sort_ts", None)

    items = fresh + kept
    # dedupe ids (last line of defence)
    uniq = {}
    for it in items:
        uniq[it["id"]] = it
    items = list(uniq.values())
    channel["items"] = items
    channel["name"] = "72h 多源鲜货"
    channel["updated_at"] = now_iso
    feed["updated_at"] = now_iso
    feed["last_checked_at"] = now_iso
    feed["edition"] = "云端 72h 鲜货池"
    next_time = (now.replace(hour=21, minute=0, second=0, microsecond=0)
                 if now.hour < 15 else
                 (now + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0))
    feed["next_check_at"] = next_time.isoformat(timespec="seconds")
    FEED.write_text(json.dumps(feed, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    all_seen_ids = sorted(set(cloud_seen.get("seen_ids", [])) | {x["id"] for x in items})
    all_seen_titles = sorted(set(cloud_seen.get("seen_titles", [])) | {x["title"] for x in items})
    CLOUD_SEEN.write_text(json.dumps({
        "updated_at": now_iso, "seen_ids": all_seen_ids, "seen_titles": all_seen_titles
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("new:", len(fresh), "total:", len(items), "next:", feed["next_check_at"])
    if fresh:
        for x in fresh[:8]:
            print("  +", x["title"])
    # tiny inline validation
    ids = [x["id"] for x in items]
    assert len(ids) == len(set(ids)), "duplicate ids"
    for x in items:
        assert x.get("title") and x.get("summary") and x.get("usage") and x.get("origin") and x.get("why")
        assert len(x.get("sources", [])) >= 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
