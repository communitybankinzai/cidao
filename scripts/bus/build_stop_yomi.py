"""バスマップ（/bus）のバス停の読みがな（public/bus/stop_yomi.json）を作る。

画面の「名前で絞りこむ」で、ひらがなでもバス停を探せるようにするためのもの。
1. GTFS の translations.txt（ja-Hrkt）に読みがあるバス停は、その公式の読みを使う
2. 無いバス停は、scripts/bus/data/town_yomi.json の町名（日本郵便の町域一覧で確かめたもの）・推定・ふつうの語を
   名前の頭から長い順に当てはめて組み立てる（カタカナ・ひらがなはそのまま）
読みの候補が複数あるときは全部入れる（どれで入れても見つかる）。組み立てられなかった名前は一覧に出す。

使い方:
  python scripts/bus/build_stop_yomi.py --net public/bus/network.json --out public/bus/stop_yomi.json \
      --gtfs C:/Temp/work/bus-map/dl/inzai.zip --gtfs C:/Temp/work/bus-map/dl/rainbow.zip

標準ライブラリだけで動く（Python 3.9 以上）。
"""
from __future__ import annotations

import argparse
import csv
import io
import itertools
import json
import sys
import unicodedata
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAX_READINGS = 4


def norm(s: str) -> str:
    """全角・半角をそろえ、空白を取る。"""
    return unicodedata.normalize('NFKC', s).replace(' ', '').replace('\u3000', '')


def to_hira(s: str) -> str:
    return ''.join(chr(ord(c) - 0x60) if '\u30a1' <= c <= '\u30f6' else c for c in s)


def gtfs_yomi(paths: list[str]) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    for p in paths:
        with zipfile.ZipFile(p) as zf:
            if 'translations.txt' not in zf.namelist():
                continue
            rows = csv.DictReader(io.StringIO(zf.read('translations.txt').decode('utf-8-sig')))
            for r in rows:
                if (r.get('table_name') or '').strip() != 'stops' or (r.get('language') or '').strip() != 'ja-Hrkt':
                    continue
                name = norm((r.get('field_value') or '').strip())
                yomi = to_hira(norm((r.get('translation') or '').strip()))
                if name and yomi:
                    out.setdefault(name, set()).add(yomi)
    return out


def compose(name: str, dic: dict[str, list[str]]) -> list[str] | None:
    """名前の頭から、辞書の語を長い順に当てはめて読みを組み立てる。当てはまらない漢字があれば None。"""
    keys = sorted(dic, key=len, reverse=True)
    parts: list[list[str]] = []
    i = 0
    while i < len(name):
        c = name[i]
        if c in '()（）・':
            i += 1
            continue
        hit = next((k for k in keys if name.startswith(k, i)), None)
        if hit:
            parts.append(dic[hit])
            i += len(hit)
            continue
        if '\u3041' <= c <= '\u3096' or '\u30a1' <= c <= '\u30fa' or c == 'ー':
            parts.append([to_hira(c)])
            i += 1
            continue
        return None
    return [''.join(x) for x in itertools.islice(itertools.product(*parts), MAX_READINGS)]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--net', default='public/bus/network.json')
    ap.add_argument('--out', default='public/bus/stop_yomi.json')
    ap.add_argument('--gtfs', action='append', default=[])
    a = ap.parse_args()

    net = json.loads(Path(a.net).read_text(encoding='utf-8'))
    names = sorted({s['name'] for s in net['stops']})
    tbl = json.loads((HERE / 'data' / 'town_yomi.json').read_text(encoding='utf-8'))
    dic: dict[str, list[str]] = {}
    for sec in ('words', 'guess', 'town'):  # 後に書いたものが優先（町名＞推定＞ふつうの語）
        for k, v in tbl[sec].items():
            dic[norm(k)] = v
    official = gtfs_yomi(a.gtfs)

    yomi: dict[str, list[str]] = {}
    missing: list[str] = []
    n_official = 0
    for name in names:
        key = norm(name)
        got: list[str] = sorted(official.get(key, set()))
        if got:
            n_official += 1
        made = compose(key, dic) or []
        for y in made:
            if y not in got:
                got.append(y)
        if not got:
            missing.append(name)
            continue
        yomi[name] = got[:MAX_READINGS]

    jst = datetime.now(timezone(timedelta(hours=9)))
    out = {
        'builtAt': jst.strftime('%Y-%m-%d'),
        'note': 'バス停の読みがな（検索用）。GTFS の公式の読み、無いものは日本郵便の町域の読みなどから組み立てた。scripts/bus/build_stop_yomi.py が作る。',
        'yomi': yomi,
    }
    Path(a.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'バス停 {len(names)} か所：公式の読み {n_official}・読みあり {len(yomi)}・読みなし {len(missing)}')
    if missing:
        print('読みを組み立てられなかった名前：' + ' / '.join(missing))
    return 0


if __name__ == '__main__':
    sys.exit(main())
