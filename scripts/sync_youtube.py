#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Đồng bộ tự động danh sách tập phim từ hệ thống kênh YouTube Chị Heo Xinh
sang data/catalog.json & sitemap.xml cho website chiheoxinh.com.

Không cần YouTube API Key (sử dụng YouTube Atom RSS Feed chính thức).
Chạy được cả trên máy tính Windows lẫn GitHub Actions tự động mỗi 6 giờ.
"""

import argparse
import datetime
import html as html_lib
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
AVATARS_DIR = ROOT_DIR / "assets" / "avatars"
TAP_DIR = ROOT_DIR / "tap"
CHANNELS_FILE = DATA_DIR / "channels.json"
CATALOG_FILE = DATA_DIR / "catalog.json"
SITEMAP_FILE = ROOT_DIR / "sitemap.xml"
TRACKER_DB_DEFAULT = Path(r"D:\STORE\.gemini\antigravity\scratch\YouTubeChannelTracker\tracker_data.db")
DEAD_VIDEO_IDS = {"L2QMuWnxrhc", "W1t1iUOvD1M"}

ATOM_NS = "{http://www.w3.org/2005/Atom}"
YT_NS = "{http://www.youtube.com/xml/schemas/2015}"
MEDIA_NS = "{http://search.yahoo.com/mrss/}"


def clean_thumbnail_url(video_id: str) -> str:
    return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"


def parse_duration_seconds(dur_str: str) -> int:
    if not dur_str:
        return 0
    parts = [p for p in str(dur_str).strip().split(":") if p.isdigit()]
    if len(parts) == 3:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    if len(parts) == 2:
        return int(parts[0]) * 60 + int(parts[1])
    if len(parts) == 1:
        return int(parts[0])
    return 0


def classify_video(title: str, channel_default_cat: str, duration: str = "") -> list[str]:
    t = (title or "").lower()
    tags = []

    is_doraemon = any(k in t for k in ["doraemon", "đô rê mon", "nobita", "mèo ú", "bảo bối", "mon tập", "mon ", "shizuka", "chaien", "xeko", "jaian", "suneo"])
    is_shin = any(k in t for k in ["shin", "bút chì", "cậu bé bút chì", "misae", "hiroshi", "himawari", "bạch tuyết", "kasukabe", "bo-chan", "kazama", "nene", "masao", "クレヨンしんちゃん", "しんちゃん"])
    is_compilation = any(
        k in t
        for k in [
            "tổng hợp",
            "tuyển tập",
            "tập đặc biệt",
            "1 tiếng",
            "2 tiếng",
            "full",
            "liên khúc",
            "compilation",
            "marathon",
            "review phim shin cậu bé bút chì tổng",
        ]
    )
    dur_sec = parse_duration_seconds(duration)
    if dur_sec >= 900:  # >= 15 phút
        is_compilation = True

    is_short = channel_default_cat == "Shorts" or "#shorts" in t or "chọn 1 bảo bối" in t or (0 < dur_sec <= 65)

    if is_shin:
        tags.append("Shin Bút Chì")
    if is_doraemon:
        tags.append("Doraemon")
    if is_compilation and not is_short:
        tags.append("Tổng Hợp")
    if is_short:
        tags.append("Shorts")

    if not tags:
        tags.append(channel_default_cat or "Anime Khác")

    # Preserve order & uniqueness
    seen = set()
    out = []
    for x in tags:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def normalize_iso_date(date_str: str) -> str:
    if not date_str:
        return ""
    s = str(date_str).strip()
    if len(s) >= 19 and "T" in s:
        return s
    return s


def fetch_rss_for_channel(channel: dict) -> list[dict]:
    cid = channel["channel_id"]
    url = f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
        },
    )
    videos = []
    raw = None
    last_exc = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read()
            break
        except Exception as exc:
            last_exc = exc
            time.sleep(0.9 * (attempt + 1))
    if raw is None:
        print(f"[WARN] Không lấy được RSS cho {channel.get('title')} ({cid}): {last_exc}", file=sys.stderr)
        return videos
    try:
        root = ET.fromstring(raw)
        for entry in root.findall(f"{ATOM_NS}entry"):
            vid_el = entry.find(f"{YT_NS}videoId")
            title_el = entry.find(f"{ATOM_NS}title")
            pub_el = entry.find(f"{ATOM_NS}published")
            if vid_el is None or not vid_el.text:
                continue
            vid = vid_el.text.strip()
            title = (title_el.text or "").strip() if title_el is not None else ""
            published_at = normalize_iso_date(pub_el.text if pub_el is not None else "")

            views = 0
            desc = ""
            group = entry.find(f"{MEDIA_NS}group")
            if group is not None:
                desc_el = group.find(f"{MEDIA_NS}description")
                if desc_el is not None and desc_el.text:
                    desc = desc_el.text.strip()[:260]
                comm = group.find(f"{MEDIA_NS}community")
                if comm is not None:
                    stats = comm.find(f"{MEDIA_NS}statistics")
                    if stats is not None and stats.attrib.get("views"):
                        try:
                            views = int(stats.attrib["views"])
                        except ValueError:
                            views = 0

            videos.append(
                {
                    "video_id": vid,
                    "channel_id": cid,
                    "title": title,
                    "published_at": published_at,
                    "views": views,
                    "duration": "",
                    "thumbnail": clean_thumbnail_url(vid),
                    "description": desc,
                    "categories": classify_video(title, channel.get("category", "Anime Khác")),
                    "featured": False,
                    "source": "rss",
                }
            )
    except Exception as exc:
        print(f"[WARN] Không lấy được RSS cho {channel.get('title')} ({cid}): {exc}", file=sys.stderr)
    return videos


def load_from_tracker_db(db_path: Path, channel_map: dict) -> list[dict]:
    if not db_path.exists():
        return []
    videos = []
    try:
        conn = sqlite3.connect(str(db_path))
        cur = conn.cursor()
        cids = list(channel_map.keys())
        placeholders = ",".join(["?"] * len(cids))
        cur.execute(
            f"""
            SELECT video_id, channel_id, title, published_at, view_count, duration, view_text
            FROM videos
            WHERE channel_id IN ({placeholders})
            """,
            cids,
        )
        for vid, cid, title, pub_at, views, duration, view_text in cur.fetchall():
            if not vid or not title:
                continue
            # Bỏ video Premiere chưa công chiếu (nếu có)
            if view_text and "Premieres" in str(view_text):
                continue
            ch = channel_map[cid]
            videos.append(
                {
                    "video_id": str(vid).strip(),
                    "channel_id": cid,
                    "title": str(title).strip(),
                    "published_at": normalize_iso_date(pub_at or ""),
                    "views": int(views or 0),
                    "duration": str(duration or "").strip(),
                    "thumbnail": clean_thumbnail_url(str(vid).strip()),
                    "description": "",
                    "categories": classify_video(title, ch.get("category", "Anime Khác"), duration or ""),
                    "featured": False,
                    "source": "db",
                }
            )
        conn.close()
    except Exception as exc:
        print(f"[WARN] Không đọc được tracker_data.db: {exc}", file=sys.stderr)
    return videos


def extract_video_id(url_or_id: str) -> str:
    s = (url_or_id or "").strip()
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", s):
        return s
    patterns = [
        r"(?:v=|/embed/|/shorts/|youtu\.be/)([A-Za-z0-9_-]{11})",
    ]
    for pat in patterns:
        m = re.search(pat, s)
        if m:
            return m.group(1)
    return ""


def fetch_oembed_title(video_id: str) -> str:
    url = f"https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={video_id}&format=json"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("title", "").strip()
    except Exception:
        return ""


def build_sitemap(domain: str, updated_iso: str, videos: list[dict]) -> str:
    date_only = updated_iso[:10]
    pages = [
        ("", "daily", "1.0"),
        ("blog.html", "weekly", "0.8"),
        ("about.html", "monthly", "0.6"),
        ("privacy.html", "monthly", "0.5"),
        ("terms.html", "monthly", "0.5"),
        ("contact.html", "monthly", "0.6"),
    ]
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for path, freq, prio in pages:
        loc = f"https://{domain}/{path}"
        lines.extend(
            [
                "  <url>",
                f"    <loc>{loc}</loc>",
                f"    <lastmod>{date_only}</lastmod>",
                f"    <changefreq>{freq}</changefreq>",
                f"    <priority>{prio}</priority>",
                "  </url>",
            ]
        )
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def generate_share_pages(domain: str, videos: list[dict], channel_map: dict, limit: int = 150) -> int:
    """Tự động sinh trang chia sẻ riêng tap/<VIDEO_ID>.html có thẻ Open Graph chuẩn Facebook/Zalo."""
    TAP_DIR.mkdir(parents=True, exist_ok=True)
    generated = 0
    for v in videos[:limit]:
        vid = v.get("video_id", "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid):
            continue
        title = html_lib.escape(v.get("title") or "Tập phim Chị Heo Xinh")
        ch = channel_map.get(v.get("channel_id", ""), {})
        ch_name = html_lib.escape(ch.get("title") or "Chị Heo Xinh")
        cats = ", ".join(v.get("categories") or ["Hoạt hình"])
        desc_raw = f"Xem ngay {v.get('title', '')} ({cats}) từ kênh {ch.get('title', 'Chị Heo Xinh')} — Miễn phí Full HD tại {domain}!"
        desc = html_lib.escape(desc_raw[:220])
        page_url = f"https://{domain}/tap/{vid}.html"
        thumb_url = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        page_html = f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} — Chị Heo Xinh</title>
  <meta name="description" content="{desc}" />
  <meta property="og:type" content="video.other" />
  <meta property="og:site_name" content="Chị Heo Xinh — {domain}" />
  <meta property="og:title" content="{title}" />
  <meta property="og:description" content="{desc}" />
  <meta property="og:url" content="{page_url}" />
  <meta property="og:image" content="{thumb_url}" />
  <meta property="og:image:width" content="480" />
  <meta property="og:image:height" content="360" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{title}" />
  <meta name="twitter:description" content="{desc}" />
  <meta name="twitter:image" content="{thumb_url}" />
  <link rel="canonical" href="{page_url}" />
  <link rel="icon" type="image/svg+xml" href="../favicon.svg" />
  <script>
    (function(){{
      var q = window.location.search || "";
      window.location.replace("../" + q + "#watch={vid}");
    }})();
  </script>
  <style>
    body{{margin:0;font-family:system-ui,sans-serif;background:#DFF4FF;color:#1E293B;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;text-align:center}}
    .box{{background:#fff;border-radius:22px;padding:24px;max-width:520px;box-shadow:0 16px 36px rgba(14,165,233,.2)}}
    img{{width:100%;border-radius:14px;margin-bottom:14px}}
    a{{display:inline-block;padding:12px 24px;border-radius:99px;background:#FACC15;color:#1E293B;font-weight:800;text-decoration:none}}
  </style>
</head>
<body>
  <div class="box">
    <img src="{thumb_url}" alt="{title}" />
    <h1 style="font-size:1.15rem;margin:0 0 8px;">{title}</h1>
    <p style="font-size:0.88rem;color:#64748B;margin:0 0 16px;">Kênh: {ch_name} • Đang mở rạp phim Chị Heo Xinh...</p>
    <a href="../#watch={vid}">▶ Bấm vào đây để xem ngay</a>
  </div>
</body>
</html>
"""
        (TAP_DIR / f"{vid}.html").write_text(page_html, encoding="utf-8")
        generated += 1
    return generated


def main():
    parser = argparse.ArgumentParser(description="Đồng bộ video YouTube cho chiheoxinh.com")
    parser.add_argument("--seed-db", action="store_true", help="Nhập thêm kho tập lịch sử từ tracker_data.db (nếu có)")
    parser.add_argument("--add-url", help="Thêm nhanh 1 link YouTube thủ công vào channels.json")
    parser.add_argument("--channel-id", default="UCDBvYAvWPl6gEq5rz9UU9Rw", help="Channel ID khi dùng --add-url")
    parser.add_argument("--featured", action="store_true", help="Ghim tập vừa thêm lên Hero Banner")
    args = parser.parse_args()

    config = json.loads(CHANNELS_FILE.read_text(encoding="utf-8"))
    channels = [c for c in config.get("channels", []) if c.get("enabled", True)]
    channel_map = {c["channel_id"]: c for c in channels}

    if args.add_url:
        vid = extract_video_id(args.add_url)
        if not vid:
            print("[ERR] Link YouTube không hợp lệ!", file=sys.stderr)
            sys.exit(1)
        title = fetch_oembed_title(vid) or f"Tập phim mới ({vid})"
        manual = config.setdefault("manual_videos", [])
        if not any(m.get("video_id") == vid for m in manual):
            manual.insert(
                0,
                {
                    "video_id": vid,
                    "channel_id": args.channel_id if args.channel_id in channel_map else channels[0]["channel_id"],
                    "title": title,
                    "published_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    "views": 0,
                    "duration": "",
                    "featured": bool(args.featured),
                },
            )
            CHANNELS_FILE.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"[OK] Đã thêm thủ công: {title} ({vid})")

    merged: dict[str, dict] = {}

    # 1. Nạp dữ liệu cũ từ catalog.json (giữ lịch sử không bị mất khi RSS chỉ trả 15 tập mới nhất)
    if CATALOG_FILE.exists():
        try:
            old_cat = json.loads(CATALOG_FILE.read_text(encoding="utf-8"))
            for v in old_cat.get("videos", []):
                vid = v.get("video_id")
                if vid and v.get("channel_id") in channel_map:
                    merged[vid] = v
        except Exception as exc:
            print(f"[WARN] Không đọc được catalog.json cũ: {exc}", file=sys.stderr)

    # 2. Tùy chọn nạp lịch sử từ tracker_data.db (chạy trên PC9050)
    if args.seed_db or not merged:
        db_vids = load_from_tracker_db(TRACKER_DB_DEFAULT, channel_map)
        for v in db_vids:
            vid = v["video_id"]
            if vid not in merged:
                merged[vid] = v
            else:
                # Giữ duration & views tốt hơn
                if v.get("duration") and not merged[vid].get("duration"):
                    merged[vid]["duration"] = v["duration"]
                if v.get("views", 0) > merged[vid].get("views", 0):
                    merged[vid]["views"] = v["views"]

    # 3. Quét YouTube RSS Feed trực tiếp cho tất cả kênh đang bật
    rss_total = 0
    for ch in channels:
        rss_vids = fetch_rss_for_channel(ch)
        rss_total += len(rss_vids)
        for v in rss_vids:
            vid = v["video_id"]
            if vid in merged:
                old = merged[vid]
                v["duration"] = old.get("duration", "") or v.get("duration", "")
                v["views"] = max(int(old.get("views", 0)), int(v.get("views", 0)))
                v["featured"] = bool(old.get("featured", False))
                v["categories"] = classify_video(v["title"], ch.get("category", "Anime Khác"), v["duration"])
            merged[vid] = v
        print(f"  + {ch['title']} ({ch['handle']}): {len(rss_vids)} tập từ RSS")

    # 4. Áp dụng danh sách video thêm thủ công (ưu tiên cao nhất)
    for m in config.get("manual_videos", []):
        vid = extract_video_id(m.get("video_id", ""))
        if not vid:
            continue
        cid = m.get("channel_id") if m.get("channel_id") in channel_map else channels[0]["channel_id"]
        ch = channel_map[cid]
        title = m.get("title") or fetch_oembed_title(vid) or f"Video {vid}"
        item = {
            "video_id": vid,
            "channel_id": cid,
            "title": title,
            "published_at": normalize_iso_date(m.get("published_at") or datetime.datetime.now(datetime.timezone.utc).isoformat()),
            "views": int(m.get("views", 0)),
            "duration": m.get("duration", ""),
            "thumbnail": clean_thumbnail_url(vid),
            "description": m.get("description", ""),
            "categories": m.get("categories") or classify_video(title, ch.get("category", "Anime Khác"), m.get("duration", "")),
            "featured": bool(m.get("featured", False)),
            "source": "manual",
        }
        if vid in merged:
            item["views"] = max(item["views"], int(merged[vid].get("views", 0)))
            if not item["duration"]:
                item["duration"] = merged[vid].get("duration", "")
        merged[vid] = item

    # Tải cache avatar cục bộ để tránh lỗi chặn hotlink / 429 trên trình duyệt
    AVATARS_DIR.mkdir(parents=True, exist_ok=True)
    channels_changed = False
    for ch in channels:
        av = ch.get("avatar_url", "")
        cid = ch["channel_id"]
        local_rel = f"assets/avatars/{cid}.jpg"
        local_abs = ROOT_DIR / local_rel
        if av.startswith("http"):
            try:
                req = urllib.request.Request(av, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=10) as r:
                    local_abs.write_bytes(r.read())
                ch["avatar_url"] = local_rel
                channels_changed = True
            except Exception as exc:
                print(f"[WARN] Không tải được avatar {ch.get('title')}: {exc}", file=sys.stderr)
        elif local_abs.exists() and not av:
            ch["avatar_url"] = local_rel
            channels_changed = True
    if channels_changed:
        CHANNELS_FILE.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")

    # Loại bỏ video đã xóa / dead
    for dead_id in DEAD_VIDEO_IDS:
        merged.pop(dead_id, None)

    # Sắp xếp mới nhất trước (video không có published_at xuống dưới theo views)
    all_videos = list(merged.values())
    for v in all_videos:
        ch = channel_map.get(v["channel_id"], {})
        v["categories"] = classify_video(v.get("title", ""), ch.get("category", "Anime Khác"), v.get("duration", ""))

    all_videos.sort(key=lambda x: (x.get("published_at") or "0000-00-00", int(x.get("views") or 0)), reverse=True)

    # Cập nhật số lượng tập thực tế cho từng kênh
    counts_by_channel = {}
    for v in all_videos:
        counts_by_channel[v["channel_id"]] = counts_by_channel.get(v["channel_id"], 0) + 1

    out_channels = []
    for ch in channels:
        c_copy = dict(ch)
        c_copy["synced_video_count"] = counts_by_channel.get(ch["channel_id"], 0)
        out_channels.append(c_copy)

    now_iso = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
    catalog = {
        "updated_at": now_iso,
        "site": config.get("site", {}),
        "stats": {
            "total_channels": len(out_channels),
            "total_videos": len(all_videos),
        },
        "channels": out_channels,
        "videos": all_videos,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CATALOG_FILE.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    domain = config["site"].get("domain", "chiheoxinh.com")
    SITEMAP_FILE.write_text(build_sitemap(domain, now_iso, all_videos), encoding="utf-8")
    share_count = generate_share_pages(domain, all_videos, channel_map, limit=150)

    print(f"\n[DONE] Đã xuất {len(all_videos)} tập phim từ {len(out_channels)} kênh -> {CATALOG_FILE}")
    print(f"       RSS mới quét: {rss_total} tập | Trang chia sẻ Facebook /tap/: {share_count} | Thời gian: {now_iso}")


if __name__ == "__main__":
    main()
