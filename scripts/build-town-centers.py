"""ごみの日の町名（src/lib/gomi.ts の GOMI_AREAS）ごとに、町の中心の座標を作る（2026-12-07 事業主決定A）。

使い道：冠水した道路の情報が追加されたとき、その地点から近い町（中心から約1.5km以内）を登録した会員にだけ知らせる。

- 座標は国土地理院の住所検索（msearch.gsi.go.jp）で付け、scripts/town-centers-geocode.json に貯める（2回目からは問い合わせない）
- 「千葉県印西市＋町名」と同じもの、または「町名＋〇丁目」をすべて拾い、その平均を町の中心とする（丁目に分かれた町）
- 町名の（ ）の中は、市の表の補足（例：木下（上町・本町・新町））なので外して調べる
- 住所検索で見つからない名前（建物名など）は MANUAL に手で書く
使い方：python scripts/build-town-centers.py → src/lib/town-centers.ts を書き出す
"""
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CACHE = HERE / 'town-centers-geocode.json'
OUT = ROOT / 'src' / 'lib' / 'town-centers.ts'
UA = 'cidao-town-centers/1.0'
PREFIX = '千葉県印西市'
KANSUJI = '一二三四五六七八九十'

# 住所検索で見つからない名前（大字の中の集落・建物名）を、どの町の中心で代えるか。
# 大字の名前が分かるものだけ書く。残りは同じ収集区域の町の平均で代える（area_fallback）。
MANUAL: dict[str, str] = {
    '発作上': '発作', '発作下': '発作',            # 発作の中の集落
    '草深上': '草深',
    '小林牧場': '小林', '小林新田': '小林', '小林台方': '小林',
    '西埜原': '大森', '七畝割': '大森', '六軒': '大森', '中の口': '大森',  # 大森の中の集落（OSM：六軒・中ノ口は大森・相嶋付近）
    '古新田': '宗甫',                               # 古新田川が宗甫を流れる（OSM）
    '鳴沢': '別所',                                 # 同じ収集区域は別所だけ
    'レーベンプラッツ印西牧の原ブランクラス': '牧の原',  # 牧の原の集合住宅
    '原（草深）': '草深',  # 住所検索の「原」は千葉ニュータウンの原一〜四丁目なので、草深の原は草深で代える
}


def gomi_areas() -> list[list[str]]:
    s = (ROOT / 'src' / 'lib' / 'gomi.ts').read_text(encoding='utf-8')
    return [re.findall(r"'([^']+)'", m.group(1)) for m in re.finditer(r"towns: \[([^\]]*)\]", s)]


def area_fallback(town: str, cache: dict) -> list[float] | None:
    """同じ収集区域の、座標の付いた町の平均（最初に見つかった区域）。集落の位置のおおよそ"""
    for towns in gomi_areas():
        if town not in towns:
            continue
        pts = [cache[base_name(t)] for t in towns if cache.get(base_name(t))]
        if pts:
            return [round(sum(p[0] for p in pts) / len(pts), 5), round(sum(p[1] for p in pts) / len(pts), 5), 0]
    return None


def gomi_towns() -> list[str]:
    s = (ROOT / 'src' / 'lib' / 'gomi.ts').read_text(encoding='utf-8')
    out: list[str] = []
    for m in re.finditer(r"towns: \[([^\]]*)\]", s):
        for t in re.findall(r"'([^']+)'", m.group(1)):
            if t not in out:
                out.append(t)
    return out


def base_name(town: str) -> str:
    return re.split(r'[（(]', town)[0].strip()


def search(q: str) -> list[dict]:
    url = 'https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + urllib.parse.quote(q)
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=30) as r:
        return json.load(r)


def center(base: str, results: list[dict]) -> list[float] | None:
    pat = re.compile('^' + re.escape(PREFIX + base) + '(?:[' + KANSUJI + ']+丁目)?$')
    pts = [r['geometry']['coordinates'] for r in results if pat.match(r['properties'].get('title', ''))]
    if not pts:
        return None
    lon = sum(p[0] for p in pts) / len(pts)
    lat = sum(p[1] for p in pts) / len(pts)
    return [round(lat, 5), round(lon, 5), len(pts)]


def main() -> None:
    cache = json.loads(CACHE.read_text(encoding='utf-8')) if CACHE.exists() else {}
    towns = gomi_towns()
    for t in towns:
        b = base_name(t)
        if b in cache:
            continue
        time.sleep(1)
        cache[b] = center(b, search(PREFIX + b))
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0), encoding='utf-8')

    lines: list[str] = []
    missing: list[str] = []
    for t in towns:
        c = None if t in MANUAL else cache.get(base_name(t))
        note = ''
        if t in MANUAL:
            c = cache.get(base_name(MANUAL[t]))
            note = f' // {MANUAL[t]}で代用'
        if c is None:
            c = area_fallback(t, cache)
            note = ' // 同じ収集区域の町の平均（おおよそ）'
        if c is None:
            missing.append(t)
            continue
        lines.append(f"  {json.dumps(t, ensure_ascii=False)}: [{c[0]}, {c[1]}],{note}")
    head = (
        '// 町の中心の座標（ごみの日の町名ごと）。scripts/build-town-centers.py が書き出す。手で直さない（2026-12-07）。\n'
        '// 国土地理院の住所検索の結果（丁目に分かれた町は丁目の平均）。冠水した道路の「近くの町」の判定に使う。\n'
        'export const TOWN_CENTERS: Record<string, readonly [number, number]> = {\n'
    )
    OUT.write_text(head + '\n'.join(lines) + '\n}\n', encoding='utf-8', newline='\n')
    print(f'towns={len(towns)} written={len(lines)} missing={len(missing)}')
    for m in missing:
        print('  MISSING', m)


if __name__ == '__main__':
    main()
