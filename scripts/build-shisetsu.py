"""しせつマップ（/shisetsu）のデータを作り直す（2026-12-06）。

  python scripts/build-shisetsu.py [ブラウザで保存した Overpass の JSON]

出力：
  src/lib/shisetsu-city.ts … 印西市オープンデータ（CC BY 4.0）を加工したもの
  src/lib/shisetsu-osm.ts  … OpenStreetMap（ODbL）から取り出したもの（このファイルは ODbL）

市のCSVは https://www.city.inzai.lg.jp/0000004803.html の一覧。版が変わったら CITY_AS_OF を直す。
OSM は Overpass API から1回だけ読む（ページを開くたびには読まない）。
"""
import csv
import io
import json
import pathlib
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CITY_BASE = 'https://www.city.inzai.lg.jp/cmsfiles/contents/0000004/4803/'
CITY_AS_OF = '令和7年12月1日時点'
UA = 'Mozilla/5.0 (CiDAO shisetsu builder)'

# 市のデータの明らかな誤り（加工した旨はページに表示する）
# 本埜保健センターの緯度経度が高花保健センターと同じ値になっている。所在地（笠神2587＝本埜支所）の値に直す
FIX_COORD = {'本埜保健センター（本埜支所内）': (35.816732, 140.201524)}


def get(url: str, data: bytes | None = None) -> bytes:
    headers = {'User-Agent': UA, 'Accept': '*/*'}
    if data is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=180) as r:
        return r.read()


def city_csv(name: str) -> list[dict]:
    raw = get(CITY_BASE + name)
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = raw.decode('cp932')
    return [{k.strip(): (v or '').strip() for k, v in row.items()} for row in csv.DictReader(io.StringIO(text))]


def num(v: str) -> float | None:
    try:
        return round(float(v), 6)
    except (TypeError, ValueError):
        return None


def build_city() -> list[list]:
    out: list[list] = []

    def add(cat, name, addr, tel, lat, lon, sub=''):
        name = ' '.join(name.split())
        if name in FIX_COORD:
            lat, lon = FIX_COORD[name]
        lat, lon = num(lat), num(lon)
        if not name or lat is None or lon is None:
            return
        out.append([cat, name, addr.removeprefix('千葉県'), tel, lat, lon, sub])

    big_to_cat = {'市役所・支所・出張所': 'madoguchi', '保健施設': 'fukushi', '福祉施設': 'fukushi',
                  '文化施設': 'bunka', 'コミュニティセンター等': 'bunka', '体育施設': 'bunka'}
    for r in city_csv('publicfacility.csv'):
        big, small = r['大分類'], r['小分類']
        cat = big_to_cat.get(big)
        if big == '児童・子育て施設':
            if small in ('保育園', '学童クラブ'):
                continue  # 専用の一覧（nursery / pupil）のほうが詳しい
            cat = 'kosodate'
        if big == '教育施設':
            if small not in ('小学校', '中学校', '幼稚園'):
                continue
            cat = 'gakko'
        if cat:
            add(cat, r['施設名'], r['所在地'], r['電話番号'], r['緯度'], r['経度'], small)
    for r in city_csv('nursery.csv'):
        add('hoikuen', r['名称'], r['所在地'], r['電話番号'], r['緯度'], r['経度'], r['区分'])
    for r in city_csv('pupil.csv'):
        add('gakudo', r['名称'], r['所在地'], r['電話番号'], r['緯度'], r['経度'], r['区分'])
    for r in city_csv('culturalproperties.csv'):
        add('bunkazai', r['名称'], r['所在地'], '', r['緯度'], r['経度'], f"{r['文化財分類']}・{r['種類']}")
    for r in city_csv('ostomate.csv'):
        add('toilet', r['施設名'], r['所在地'], r['電話番号'], r['緯度'], r['経度'], 'オストメイト対応（市の施設）')
    for r in city_csv('122319_bicycle_parking.csv'):
        sub = '・'.join(x for x in [r['公営駐輪場_説明'], r['公営駐輪場_屋内外'],
                                     f"{r['公営駐輪場_最大駐輪台数']}台" if r['公営駐輪場_最大駐輪台数'] else ''] if x)
        add('churin', r['公営駐輪場_名称'], '', '', r['公営駐輪場_緯度'], r['公営駐輪場_経度'], sub)
    return out


OSM_QUERY = """
[out:json][timeout:120];
area["name"="印西市"]["boundary"="administrative"]->.a;
(
  nwr["leisure"="park"](area.a);
  nwr["shop"="convenience"](area.a);
  nwr["shop"="supermarket"](area.a);
  nwr["amenity"="atm"](area.a);
  nwr["amenity"="post_office"](area.a);
  nwr["amenity"="fuel"](area.a);
  nwr["amenity"="toilets"](area.a);
);
out center tags;
"""


def osm_cat(t: dict) -> str | None:
    if t.get('leisure') == 'park':
        return 'park'
    if t.get('shop') == 'convenience':
        return 'conveni'
    if t.get('shop') == 'supermarket':
        return 'super'
    if t.get('amenity') in ('atm', 'post_office'):
        return 'atm'
    if t.get('amenity') == 'fuel':
        return 'fuel'
    if t.get('amenity') == 'toilets':
        return 'toilet'
    return None


def build_osm(saved: str | None = None) -> list[list]:
    if saved:
        # Overpass がこの PC の curl・Python を 406 で断る日がある（2026-12-06）。
        # そのときはブラウザで同じ問い合わせを投げて保存した JSON を渡す：python scripts/build-shisetsu.py <保存した.json>
        return rows_from_osm(json.loads(pathlib.Path(saved).read_text(encoding='utf-8')))
    body = urllib.parse.urlencode({'data': OSM_QUERY}).encode()
    # 2026-12-06：overpass-api.de は 406、private.coffee は DB なしで返ったため、使えるサーバーを順に試す
    last: Exception | None = None
    for ep in ('https://overpass.kumi.systems/api/interpreter', 'https://overpass-api.de/api/interpreter'):
        try:
            data = json.loads(get(ep, body))
            break
        except Exception as e:  # noqa: BLE001
            last = e
    else:
        raise RuntimeError(f'Overpass に接続できません: {last}')
    return rows_from_osm(data)


def rows_from_osm(data: dict) -> list[list]:
    out: list[list] = []
    seen = set()
    for e in data['elements']:
        t = e.get('tags', {})
        cat = osm_cat(t)
        lat = e.get('lat') or (e.get('center') or {}).get('lat')
        lon = e.get('lon') or (e.get('center') or {}).get('lon')
        if not cat or lat is None or lon is None:
            continue
        name = t.get('name:ja') or t.get('name') or ''
        brand = t.get('brand:ja') or t.get('brand') or t.get('operator') or ''
        if not name:
            if cat == 'park':
                continue  # 名前の無い小さな緑地は出さない
            name = brand or {'conveni': 'コンビニ', 'super': 'スーパー', 'atm': 'ATM', 'fuel': 'ガソリンスタンド', 'toilet': 'トイレ'}[cat]
        sub = ''
        if t.get('amenity') == 'post_office':
            sub = '郵便局'
        elif cat == 'toilet':
            sub = '車いす対応' if t.get('wheelchair') == 'yes' else ''
        key = (cat, name, round(lat, 4), round(lon, 4))
        if key in seen:
            continue
        seen.add(key)
        out.append([cat, name, round(lat, 6), round(lon, 6), sub])
    out.sort(key=lambda r: (r[0], r[1]))
    return out


def write_ts(path: pathlib.Path, header: str, const: str, typ: str, rows: list[list]) -> None:
    lines = [header, f'export const {const}: {typ}[] = [']
    lines += [f'  {json.dumps(r, ensure_ascii=False)},' for r in rows]
    lines.append(']')
    path.write_text('\n'.join(lines) + '\n', encoding='utf-8', newline='\n')


def main() -> None:
    city = build_city()
    write_ts(
        ROOT / 'src/lib/shisetsu-city.ts',
        '// 自動生成（scripts/build-shisetsu.py）。手で直さない。\n'
        f'// 出典：印西市オープンデータ（{CITY_AS_OF}・CC BY 4.0）https://www.city.inzai.lg.jp/0000004803.html を加工\n'
        '// 並び：[種類, 名前, 所在地, 電話, 緯度, 経度, 補足]\n'
        f"export const SHISETSU_CITY_AS_OF = '{CITY_AS_OF}'\n"
        'export type CityRow = [string, string, string, string, number, number, string]',
        'SHISETSU_CITY', 'CityRow', city)
    import sys
    osm = build_osm(sys.argv[1] if len(sys.argv) > 1 else None)
    write_ts(
        ROOT / 'src/lib/shisetsu-osm.ts',
        '// 自動生成（scripts/build-shisetsu.py）。手で直さない。\n'
        '// このファイルのデータは © OpenStreetMap contributors。Open Database License（ODbL）で提供する。\n'
        '// https://www.openstreetmap.org/copyright\n'
        '// 並び：[種類, 名前, 緯度, 経度, 補足]\n'
        'export type OsmRow = [string, string, number, number, string]',
        'SHISETSU_OSM', 'OsmRow', osm)
    from collections import Counter
    print('city', len(city), dict(Counter(r[0] for r in city)))
    print('osm', len(osm), dict(Counter(r[0] for r in osm)))


if __name__ == '__main__':
    main()
