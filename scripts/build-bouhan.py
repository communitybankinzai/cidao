"""防犯マップ（/bouhan・2026-12-07）のデータを作る。

使い方:
  python scripts/build-bouhan.py <県警CSVのフォルダ> <警察庁 本票CSVのフォルダ>

- 県警CSVのフォルダ: 千葉県警「犯罪発生情報のオープンデータ」の7種のCSVを、ファイル名の頭に年（西暦4桁_）を付けて置く
  （例 2025_000074746.csv）。取り先 https://www.police.pref.chiba.jp/seisoka/safe-life_publicspace-statistics_00002.html
- 警察庁 本票CSVのフォルダ: 交通事故統計オープンデータの honhyo_<年>.csv を置く。
  取り先 https://www.npa.go.jp/publications/statistics/koutsuu/opendata/index_opendata.html
- 盗難は町丁目ごとに数え、町丁目の位置は国土地理院の住所検索で付ける（scripts/bouhan-geocode.json に貯める）
- 書き出し先: src/lib/bouhan-data.ts
"""
import csv
import io
import json
import pathlib
import sys
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / 'src' / 'lib' / 'bouhan-data.ts'
GEOCODE = HERE / 'bouhan-geocode.json'
UA = 'Mozilla/5.0 (CiDAO bouhan builder)'

THEFT_KINDS = ['自転車盗', 'オートバイ盗', '自動車盗', '車上ねらい', '部品ねらい', '自動販売機ねらい', 'ひったくり']

# 警察庁の本票：千葉県＝44、印西警察署＝112、印西市＝231
NPA_PREF, NPA_STATION, NPA_CITY = '44', '112', '231'

_AREA = json.loads((HERE / 'inzai-area.json').read_text(encoding='utf-8'))


def _in_ring(lon, lat, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_inzai(lat: float, lon: float) -> bool:
    return any(_in_ring(lon, lat, p[0]) and not any(_in_ring(lon, lat, h) for h in p[1:]) for p in _AREA['polygons'])


def read_csv(path: pathlib.Path) -> list[dict]:
    raw = path.read_bytes()
    try:
        text = raw.decode('cp932')
    except UnicodeDecodeError:
        text = raw.decode('utf-8-sig')
    return [{(k or '').strip().strip('"'): (v or '').strip() for k, v in row.items()} for row in csv.DictReader(io.StringIO(text))]


# ---------- 盗難（県警） ----------
def build_theft(folder: pathlib.Path):
    counts: dict[str, dict[int, Counter]] = defaultdict(lambda: defaultdict(Counter))
    years: set[int] = set()
    for f in sorted(folder.glob('*.csv')):
        year = int(f.name[:4])
        for r in read_csv(f):
            if r.get('市区町村（発生地）') != '印西市':
                continue
            kind = r.get('手口', '')
            if kind not in THEFT_KINDS:
                raise SystemExit(f'知らない手口: {kind} ({f.name})')
            town = r.get('町丁目（発生地）', '') or '（町名なし）'
            counts[town][year][kind] += 1
            years.add(year)
    return counts, sorted(years)


def geocode(towns: list[str]) -> dict:
    cache = json.loads(GEOCODE.read_text(encoding='utf-8')) if GEOCODE.exists() else {}
    for t in towns:
        if cache.get(t) or t == '（町名なし）':
            continue
        q = '千葉県印西市' + t
        req = urllib.request.Request('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + urllib.parse.quote(q), headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=60) as r:
            d = json.loads(r.read())
        # 別の市の同じ町名を拾わないよう、「印西市」と町名の頭2文字を含むものだけ使う
        # 地理院の名前は「原一丁目」のように漢数字なので、頭の2文字も漢数字にそろえてから比べる
        head = t[:2].translate(str.maketrans('１２３４５６７８９', '一二三四五六七八九'))
        hit = next((x for x in d if '印西市' in x['properties']['title'] and head in x['properties']['title']), None) if d else None
        if hit:
            lon, lat = hit['geometry']['coordinates']
            cache[t] = [round(lat, 5), round(lon, 5), hit['properties']['title']]
        else:
            cache[t] = None
    GEOCODE.write_text(json.dumps(cache, ensure_ascii=False, indent=0) + '\n', encoding='utf-8', newline='\n')
    return cache


# ---------- 人身事故（警察庁） ----------
def dms(v: str, deg_len: int) -> float:
    """354812095 → 35度48分12.095秒 → 10進の度"""
    d, m, s = int(v[:deg_len]), int(v[deg_len:deg_len + 2]), int(v[deg_len + 2:]) / 1000
    return round(d + m / 60 + s / 3600, 5)


def build_accidents(folder: pathlib.Path):
    rows = []
    years: set[int] = set()
    for f in sorted(folder.glob('honhyo_*.csv')):
        with f.open(encoding='cp932', errors='replace', newline='') as fh:
            for r in csv.DictReader(fh):
                r = {k.replace('　', '').replace(' ', ''): v for k, v in r.items()}
                if (r['都道府県コード'], r['警察署等コード'], r['市区町村コード']) != (NPA_PREF, NPA_STATION, NPA_CITY):
                    continue
                # 市区町村コードで印西市と決まっているので、境界での絞り込みはしない（件数を警察庁の数とそろえる）
                lat, lon = dms(r['地点緯度（北緯）'], 2), dms(r['地点経度（東経）'], 3)
                kinds = {r['当事者種別（当事者A）'], r['当事者種別（当事者B）']}
                who = 0 if (r['事故類型'] == '01' or '61' in kinds) else 1 if kinds & {'51', '52'} else 2
                # 年は統計の年（ファイルの年）。前年の暮れに起きて翌年の統計に入ったものも、その統計の年に数える
                y = int(f.stem.split('_')[1])
                years.add(y)
                rows.append([lat, lon, y, int(r['発生日時月']), int(r['発生日時時']), who, 1 if r['事故内容'] == '1' else 0])
    rows.sort(key=lambda x: (x[2], x[3], x[0]))
    return rows, sorted(years)


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    counts, t_years = build_theft(pathlib.Path(sys.argv[1]))
    cache = geocode(sorted(counts))
    towns, lost = [], Counter()
    for t in sorted(counts):
        by_year = [[counts[t][y][k] for k in THEFT_KINDS] for y in t_years]
        g = cache.get(t)
        if not g or not in_inzai(g[0], g[1]):
            for y in t_years:
                lost[y] += sum(counts[t][y].values())
            continue
        towns.append([t, g[0], g[1], by_year])
    acc, a_years = build_accidents(pathlib.Path(sys.argv[2]))

    total = {y: sum(sum(c[y].values()) for c in counts.values()) for y in t_years}
    lines = [
        '// 防犯マップ（/bouhan）のデータ。scripts/build-bouhan.py が作る。手で直さない。',
        '// 盗難：千葉県警「犯罪発生情報のオープンデータ」を町丁目ごとに数え、位置は国土地理院の住所検索で付けた（加工）',
        '// 人身事故：警察庁「交通事故統計オープンデータ」本票から、印西市内の発生地点を取り出した（加工）',
        f'export const THEFT_KINDS = {json.dumps(THEFT_KINDS, ensure_ascii=False)} as const',
        f'export const THEFT_YEARS = {json.dumps(t_years)}',
        '/** 年ごとの印西市全体の件数（位置が付かなかった町の分も含む） */',
        f'export const THEFT_TOTAL: Record<number, number> = {json.dumps(total)}',
        '/** [町丁目, 緯度, 経度, 年ごと（THEFT_YEARS の順）に手口ごと（THEFT_KINDS の順）の件数] */',
        'export const THEFT_TOWNS: [string, number, number, number[][]][] = [',
        *[f'  {json.dumps(t, ensure_ascii=False, separators=(",", ":"))},' for t in towns],
        ']',
        f'export const ACCIDENT_YEARS = {json.dumps(a_years)}',
        '/** [緯度, 経度, 年, 月, 時, だれが（0=歩行者 1=自転車 2=車・バイクだけ）, 死亡事故なら1] */',
        'export const ACCIDENTS: [number, number, number, number, number, 0 | 1 | 2, 0 | 1][] = [',
        *[f'  {json.dumps(a, separators=(",", ":"))},' for a in acc],
        ']',
        '',
    ]
    OUT.write_text('\n'.join(lines), encoding='utf-8', newline='\n')
    print(f'盗難: {len(towns)} 町・年ごと {total}・位置が付かず地図から外した件数 {dict(lost)}')
    print(f'人身事故: {len(acc)} 件 {dict(Counter(a[2] for a in acc))}・歩行者 {sum(a[5] == 0 for a in acc)}・自転車 {sum(a[5] == 1 for a in acc)}・死亡 {sum(a[6] for a in acc)}')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
