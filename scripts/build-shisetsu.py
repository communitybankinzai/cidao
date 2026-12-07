"""施設マップ（/shisetsu）のデータを作り直す（2026-12-06・2026-12-07 に種類と出典を広げた）。

  python scripts/build-shisetsu.py [--osm 保存したOverpassのJSON] [--openpoi OpenPOIの取得済みJSON]

出力（どれも自動生成・手で直さない）：
  src/lib/shisetsu-city.ts … 印西市オープンデータ（CC BY 4.0）を加工したもの。介護事業所は住所から国土地理院の住所検索で位置を付けた
  src/lib/shisetsu-osm.ts  … OpenStreetMap（ODbL）から取り出したもの（このファイルは ODbL）
  src/lib/shisetsu-poi.ts  … OpenPOI API（Overture Maps＝CDLA-Permissive-2.0 ほか・食品営業許可のオープンデータ）から、
                             名前で種類が分かるものだけ取り出したもの。各件に出典の番号を残す
  src/lib/shisetsu-food.ts … CBI の食レポマップ（site/gourmet-map/osm-shops.json）の印西市内の飲食店

病院・診療所・歯科は src/lib/hospitals.ts（病院マップ）をそのまま使う（ここでは作らない）。

市のCSVは https://www.city.inzai.lg.jp/0000004803.html の一覧。版が変わったら CITY_AS_OF を直す。
OSM は Overpass API から1回だけ読む（ページを開くたびには読まない）。
OpenPOI は 食レポマップの作り直し（site/gourmet-map/pipeline/build_shops.py）が貯めた _cache/openpoi_raw.json を読む
（印西市を含む範囲を区画に分けて取った生データ。取り直すときは build_shops.py の fetch_openpoi を使う）。
印西市内かどうかは scripts/inzai-area.json（気象庁「市町村等をまとめた地域等」の印西市の形）で決める。
"""
import argparse
import csv
import io
import json
import math
import pathlib
import re
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
HERE = pathlib.Path(__file__).resolve().parent
CITY_BASE = 'https://www.city.inzai.lg.jp/cmsfiles/contents/0000004/4803/'
CITY_AS_OF = '令和7年12月1日時点'
FOOD_URL = 'https://communitybankinzai.github.io/cbi-site/gourmet-map/osm-shops.json'
UA = 'Mozilla/5.0 (CiDAO shisetsu builder)'

# 市のデータの明らかな誤り（加工した旨はページに表示する）
# 本埜保健センターの緯度経度が高花保健センターと同じ値になっている。所在地（笠神2587＝本埜支所）の値に直す
FIX_COORD = {'本埜保健センター（本埜支所内）': (35.816732, 140.201524)}


def get(url: str, data: bytes | None = None) -> bytes:
    headers = {'User-Agent': UA, 'Accept': '*/*'}
    if data is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=240) as r:
        return r.read()


def city_csv(name: str) -> list[dict]:
    raw = get(CITY_BASE + name)
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = raw.decode('cp932')
    return [{k.strip(): (v or '').strip() for k, v in row.items()} for row in csv.DictReader(io.StringIO(text))]


def num(v) -> float | None:
    try:
        return round(float(v), 6)
    except (TypeError, ValueError):
        return None


# ---------- 印西市内かどうか ----------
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


# ---------- 市のオープンデータ ----------
def geocode_care(rows: list[dict]) -> dict:
    """介護事業所の CSV には位置が無い。住所から国土地理院の住所検索で位置を付け、scripts/shisetsu-geocode.json に貯める"""
    path = HERE / 'shisetsu-geocode.json'
    cache = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}
    for r in rows:
        q = '千葉県印西市' + r['所在地_町字'] + r['所在地_番地以下']
        if q in cache:
            continue
        url = 'https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + urllib.parse.quote(q)
        d = json.loads(get(url))
        if d:
            lon, lat = d[0]['geometry']['coordinates']
            title = d[0]['properties']['title']
            approx = not any(ch.isdigit() for ch in title.replace('丁目', ''))
            cache[q] = [round(lat, 6), round(lon, 6), approx, title]
        else:
            cache[q] = None
    path.write_text(json.dumps(cache, ensure_ascii=False, indent=0) + '\n', encoding='utf-8', newline='\n')
    return cache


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

    # 介護事業所（2026-12-07）。同じ名前・同じ住所の行（サービスごとに1行）は1件にまとめ、サービスを補足に並べる
    care = city_csv('122319_care_service.csv')
    geo = geocode_care(care)
    merged: dict[tuple, dict] = {}
    for r in care:
        q = '千葉県印西市' + r['所在地_町字'] + r['所在地_番地以下']
        g = geo.get(q)
        if not g:
            continue
        key = (' '.join(r['介護サービス事業所名称'].split()), q)
        m = merged.setdefault(key, {'r': r, 'g': g, 'svc': []})
        if r['実施サービス'] and r['実施サービス'] not in m['svc']:
            m['svc'].append(r['実施サービス'])
    for (name, q), m in merged.items():
        r, (lat, lon, approx, _title) = m['r'], m['g']
        addr = r['所在地_連結表記'].removeprefix('千葉県')
        sub = '・'.join(m['svc']) + ('（位置はおおよそ）' if approx else '')
        add('kaigo', name, addr, r['電話番号'], lat, lon, sub)
    return out


# ---------- OpenStreetMap ----------
OSM_QUERY = """
[out:json][timeout:180];
area["name"="印西市"]["boundary"="administrative"]->.a;
(
  nwr["amenity"](area.a);
  nwr["shop"](area.a);
  nwr["leisure"](area.a);
  nwr["tourism"](area.a);
  nwr["healthcare"](area.a);
  nwr["office"](area.a);
  nwr["craft"](area.a);
);
out center tags;
"""

SPORTS_LEISURE = {'fitness_centre', 'sports_centre', 'golf_course', 'bowling_alley', 'swimming_pool', 'stadium', 'ice_rink'}


def osm_cat(t: dict) -> str | None:
    a, s, le = t.get('amenity'), t.get('shop'), t.get('leisure')
    if le == 'park':
        return 'park'
    if s == 'convenience':
        return 'conveni'
    if s == 'supermarket':
        return 'super'
    if a in ('atm', 'post_office', 'bank'):
        return 'atm'
    if a == 'fuel':
        return 'fuel'
    if a == 'toilets':
        return 'toilet'
    if a in ('police', 'fire_station'):
        return 'koban'
    if a == 'pharmacy' or s == 'chemist':
        return 'yakkyoku'
    if s in ('hairdresser', 'beauty'):
        return 'biyo'
    if a in ('prep_school', 'driving_school', 'music_school', 'language_school'):
        return 'juku'
    if le in SPORTS_LEISURE:
        return 'sports' if t.get('name') else None
    if a == 'place_of_worship':
        return 'jisha'
    if s in ('car', 'car_repair', 'car_parts', 'tyres', 'motorcycle') or a == 'car_wash':
        return 'car'
    if a == 'parking':
        return 'parking' if t.get('name') else None  # 名前の無い駐車場（店の駐車場の区画など）は出さない
    if s in ('farm', 'greengrocer'):
        return 'chokubai'
    if s and s not in ('vacant', 'yes'):
        return 'kaimono' if t.get('name') else None
    return None


OSM_DEFAULT_NAME = {'conveni': 'コンビニ', 'super': 'スーパー', 'atm': 'ATM', 'fuel': 'ガソリンスタンド', 'toilet': 'トイレ'}


def build_osm(saved: str | None = None) -> list[list]:
    if saved:
        # Overpass がこの PC の curl・Python を 406 で断る日がある（2026-12-06）。
        # そのときはブラウザなどで同じ問い合わせを投げて保存した JSON を渡す：python scripts/build-shisetsu.py --osm <保存した.json>
        return rows_from_osm(json.loads(pathlib.Path(saved).read_text(encoding='utf-8')))
    body = urllib.parse.urlencode({'data': OSM_QUERY}).encode()
    # 2026-12-06：overpass-api.de は 406、private.coffee は DB なし。2026-12-07：kumi も DB なし・maps.mail.ru は通った
    last: Exception | None = None
    for ep in ('https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
               'https://overpass-api.de/api/interpreter'):
        try:
            data = json.loads(get(ep, body))
            if data.get('elements'):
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
            if cat not in OSM_DEFAULT_NAME:
                continue  # 名前の無い公園・寺社などは出さない
            name = brand or OSM_DEFAULT_NAME[cat]
        sub = ''
        if t.get('amenity') == 'post_office':
            sub = '郵便局'
        elif t.get('amenity') == 'bank':
            sub = '銀行'
        elif t.get('amenity') == 'police':
            sub = '警察（交番・駐在所）'
        elif t.get('amenity') == 'fire_station':
            sub = '消防'
        elif cat == 'toilet':
            sub = '車いす対応' if t.get('wheelchair') == 'yes' else ''
        key = (cat, name, round(lat, 4), round(lon, 4))
        if key in seen:
            continue
        seen.add(key)
        out.append([cat, name, round(lat, 6), round(lon, 6), sub])
    out.sort(key=lambda r: (r[0], r[1]))
    return out


# ---------- OpenPOI（Overture Maps・食品営業許可） ----------
# 名前で種類を決める。どれにも当たらないものは出さない（Overture には交差点・地名・会社の事務所なども混ざるため）。
# 上から順に見て、最初に当たった種類にする。
EXCLUDE = re.compile(r'(予定地|跡地|交差点|ホールディングス|Holdings|トレーディング|コーポレーション|GROUP|工務店|営業部|テクノ|加工|卸|桜並木|^南無|前$|川$|^MALL$|^有限会社|^株式会社|事務所|本社|営業所|工場|センター$|株式会社$|有限会社$|後援会|組合$|霊園|管理|倉庫|物流|ロジスティクス|研究|車両基地)')
RULES: list[tuple[str, re.Pattern, set | None]] = [
    ('koban', re.compile(r'(交番|駐在所|警察署|消防署|分署|消防本部)'), None),
    ('yakkyoku', re.compile(r'(薬局|ドラッグ|くすりの|クスリ|ウエルシア|マツモトキヨシ|サンドラッグ|ツルハ|セイムス|Pharmacy|調剤)'), None),
    ('juku', re.compile(r'(塾|予備校|ゼミ|個別指導|学習|英会話|英語|公文|KUMON|ECC|そろばん|珠算|書道|習字|ピアノ|音楽教室|リトミック|プログラミング|'
                        r'教室|スクール|アカデミー|道場|自動車学校|ダンス)'), None),
    ('sports', re.compile(r'(ジム|フィットネス|カーブス|エニタイム|chocoZAP|ボルダリング|Bouldering|ボウリング|テニス|ゴルフ|バッティング|'
                          r'スポーツクラブ|スイミング|プール|射撃|インドアフィールド|U-?BOX|ヨガ|ピラティス)', re.I), None),
    ('biyo', re.compile(r'(ヘア|hair|美容|理容|理髪|カット|バーバー|barber|ネイル|nail|まつ|アイラッシュ|エステ|サロン|salon)', re.I), None),
    ('atm', re.compile(r'(銀行|信用金庫|信金|郵便局|農業協同組合|ＪＡ|^JA)'), None),
    ('fuel', re.compile(r'(ENEOS|エネオス|出光|apollostation|コスモ石油|給油所|ＳＳ$|SS$|ガソリン)'), None),
    ('car', re.compile(r'(自動車|オート(?!バイ)|モータース|車検|タイヤ|洗車|カーコンビニ|板金|整備|ダイハツ|トヨタ|トヨペット|カローラ|ネッツ|日産|'
                       r'ホンダ|Honda|スズキ|マツダ|スバル|三菱|オートバックス|イエローハット|Yellow Hat|アップガレージ|ピットイン|ピアピット|Nissan|Motors?|Motoring|Auto|バイク|(?<!リ)サイクル)', re.I), None),
    ('parking', re.compile(r'^(?!.*自転車)(?=.*(駐車場|パーキング|タイムズ|特P|リパーク|名鉄協商|NPC24H)).*(駐車場|パーキング|タイムズ|特P|リパーク|名鉄協商|NPC24H)'), None),
    ('conveni', re.compile(r'^(?=.*店)(セブン|ローソン|ファミリーマート|ミニストップ|デイリーヤマザキ|ヤマザキショップ|NewDays|ニューデイズ)'), None),
    ('super', re.compile(r'(カスミ|ランドローム|コモディイイダ|ヤオコー|ベルク|マルエツ|ロピア|業務スーパー|コストコ(?!.*(ガス|予定))|西友|ヨークマート|'
                         r'フードマーケット|オーケー|ビッグ・?エー|ジャパンミート|まいばすけっと|トライアル|ナリタヤ|せんどう|ベイシア|'
                         r'イオンスタイル|イオンフードスタイル|ダイエー)'), None),
    ('chokubai', re.compile(r'^(?!カルディ)(?=.*(直売|農園|果樹園|農産物|ファーム|梨園|なし園|いちご|苺|ブルーベリー|牧場)).*(直売|農園|果樹園|農産物|ファーム|梨園|なし園|いちご|苺|ブルーベリー|牧場)'), None),
    ('jisha', re.compile(r'(神社|寺$|寺\b|院$|観音|不動尊|稲荷|八幡|天満宮|大師|教会|堂$)'), {'tourism', 'public_facility', 'unknown', 'service_other'}),
    ('kaimono', re.compile(r'.'), {'retail_other'}),  # 小売で、上のどれにも当たらないもの（衣料・家電・100円・ホームセンターなど）
]
NOT_SHOP = re.compile(r'(銭湯|セカンドストリート|医院|病院|クリニック|歯科|整骨|接骨|鍼|はり|きゅう|整体|美容外科|保育|幼稚園|こども園|小学校|中学校|高校|大学|'
                      r'デイサービス|放課後等|介護|福祉|老人|看護|リハビリ|葬|斎場)')


def norm(s: str) -> str:
    s = unicodedata.normalize('NFKC', s or '').lower()
    s = re.sub(r'(株式会社|有限会社|合同会社|\(株\)|\(有\))', '', s)
    return re.sub(r'[\s・\-ー()（）「」『』,.、。&＆]', '', s)


def same_name(a: str, b: str) -> bool:
    a, b = norm(a), norm(b)
    if not a or not b:
        return False
    return a == b or (len(a) >= 3 and a in b) or (len(b) >= 3 and b in a)


def dist_m(lat1, lon1, lat2, lon2) -> float:
    dy = (lat1 - lat2) * 111_000
    dx = (lon1 - lon2) * 111_000 * math.cos(math.radians(lat1))
    return math.hypot(dx, dy)


def poi_cat(x: dict) -> str | None:
    name = (x.get('name') or '').strip()
    if not name or EXCLUDE.search(name) or name in ('郵便局', 'ENEOS', 'ヤマト運輸'):
        return None
    if x.get('source') == 'overture' and (x.get('licenses') or []) == ['CC0-1.0']:
        # 2026-12-07 調べ：この出典（2026-09-09 更新の店舗ブランドのデータ）は、OSM や他の出典の同じ施設より
        # 北西に約460m（緯度 -0.0032・経度 +0.0033）ずれている。古い日本測地系のままとみられるので使わない
        return None
    c = x.get('category') or ''
    if c in ('restaurant', 'cafe', 'fast_food', 'bakery', 'bar_izakaya', 'station', 'lodging'):
        return None  # 飲食は食レポマップのデータを使う。駅・宿は出さない
    if c == 'convenience_store' and not re.search(r'店', name):
        return None  # 「セブン-イレブン」だけのように店名の無いものは、どの店か確かめられないので出さない
    if c == 'education' and x.get('source') == 'p29':
        return None  # 学校は市のデータを使う
    for cat, pat, only in RULES:
        if only is not None and c not in only:
            continue
        if cat not in ('koban', 'yakkyoku') and NOT_SHOP.search(name):
            continue
        if pat.search(name):
            return cat
    return None


def build_poi(path: str, taken: list[list]) -> tuple[list[list], list[str]]:
    """taken＝すでに入っている [種類, 名前, 緯度, 経度] の一覧（市・OSM）。近くの同じ種類・似た名前は重ねない"""
    data = json.loads(pathlib.Path(path).read_text(encoding='utf-8'))
    attrs: list[str] = []

    def attr_idx(x: dict) -> int:
        a = ' / '.join(x.get('attributions') or []) + '｜' + ' / '.join(x.get('licenses') or [])
        if a not in attrs:
            attrs.append(a)
        return attrs.index(a)

    order = {'p05': 0, 'jff': 1, 'overture': 2}
    rows: list[list] = []
    kept: list[list] = [list(t) for t in taken]
    for x in sorted(data['results'], key=lambda x: order.get(x.get('source'), 3)):
        lat, lon = x.get('lat'), x.get('lng')
        if lat is None or lon is None or not in_inzai(lat, lon):
            continue
        cat = poi_cat(x)
        if not cat:
            continue
        name = ' '.join(x['name'].split())
        dup = False
        for k in kept:
            if k[0] != cat:
                continue
            d = dist_m(lat, lon, k[2], k[3])
            if d < 40 or (d < 250 and same_name(name, k[1])):
                dup = True
                break
        if dup:
            continue
        addr = re.sub(r'^千葉県', '', x.get('address') or '')
        site = x.get('website') if str(x.get('website') or '').startswith('http') else ''
        rows.append([cat, name, addr, round(lat, 6), round(lon, 6), site, attr_idx(x)])
        kept.append([cat, name, lat, lon])
    rows.sort(key=lambda r: (r[0], r[1]))
    return rows, attrs


# ---------- 食レポマップの飲食店 ----------
def build_food() -> tuple[list[list], str]:
    d = json.loads(get(FOOD_URL))
    rows = [[s['name'], round(s['lat'], 6), round(s['lon'], 6), s.get('kind') or ''] for s in d['shops'] if s.get('area') == 'inzai']
    rows.sort(key=lambda r: r[0])
    return rows, d.get('generatedAt', '')[:10]


def write_ts(path: pathlib.Path, header: str, const: str, typ: str, rows: list[list]) -> None:
    lines = [header, f'export const {const}: {typ}[] = [']
    lines += [f'  {json.dumps(r, ensure_ascii=False)},' for r in rows]
    lines.append(']')
    path.write_text('\n'.join(lines) + '\n', encoding='utf-8', newline='\n')


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--osm', help='ブラウザなどで保存した Overpass の JSON')
    ap.add_argument('--openpoi', required=True, help='site/gourmet-map/pipeline/_cache/openpoi_raw.json')
    args = ap.parse_args()

    city = build_city()
    write_ts(
        ROOT / 'src/lib/shisetsu-city.ts',
        '// 自動生成（scripts/build-shisetsu.py）。手で直さない。\n'
        f'// 出典：印西市オープンデータ（{CITY_AS_OF}・CC BY 4.0）https://www.city.inzai.lg.jp/0000004803.html を加工\n'
        '// 介護事業所（kaigo）は住所から国土地理院の住所検索（https://msearch.gsi.go.jp/）で位置を付けた\n'
        '// 並び：[種類, 名前, 所在地, 電話, 緯度, 経度, 補足]\n'
        f"export const SHISETSU_CITY_AS_OF = '{CITY_AS_OF}'\n"
        'export type CityRow = [string, string, string, string, number, number, string]',
        'SHISETSU_CITY', 'CityRow', city)

    osm = build_osm(args.osm)
    write_ts(
        ROOT / 'src/lib/shisetsu-osm.ts',
        '// 自動生成（scripts/build-shisetsu.py）。手で直さない。\n'
        '// このファイルのデータは © OpenStreetMap contributors。Open Database License（ODbL）で提供する。\n'
        '// https://www.openstreetmap.org/copyright\n'
        '// 並び：[種類, 名前, 緯度, 経度, 補足]\n'
        'export type OsmRow = [string, string, number, number, string]',
        'SHISETSU_OSM', 'OsmRow', osm)

    taken = [[r[0], r[1], r[4], r[5]] for r in city] + [[r[0], r[1], r[2], r[3]] for r in osm]
    poi, attrs = build_poi(args.openpoi, taken)
    fetched = json.loads(pathlib.Path(args.openpoi).read_text(encoding='utf-8')).get('fetchedAt', '')[:10]
    write_ts(
        ROOT / 'src/lib/shisetsu-poi.ts',
        '// 自動生成（scripts/build-shisetsu.py）。手で直さない。\n'
        f'// 出典：OpenPOI API（https://openpoiapi.com/attribution.html・{fetched} 取得）。名前で種類が分かるものだけを取り出し、種類をまとめ直した。\n'
        '// 各件の最後の数字は SHISETSU_POI_ATTR（出典｜ライセンス）の番号。\n'
        '// 並び：[種類, 名前, 所在地, 緯度, 経度, ホームページ, 出典の番号]\n'
        f"export const SHISETSU_POI_FETCHED = '{fetched}'\n"
        f'export const SHISETSU_POI_ATTR: string[] = {json.dumps(attrs, ensure_ascii=False)}\n'
        'export type PoiRow = [string, string, string, number, number, string, number]',
        'SHISETSU_POI', 'PoiRow', poi)

    food, food_at = build_food()
    write_ts(
        ROOT / 'src/lib/shisetsu-food.ts',
        '// 自動生成（scripts/build-shisetsu.py）。手で直さない。\n'
        f'// 出典：CBI「印西 食レポマップ」のお店の一覧（{FOOD_URL}・{food_at} 作成）の印西市内の分。\n'
        '// もとは © OpenStreetMap contributors（ODbL）／ OpenPOI API（Overture Maps・食品営業許可のオープンデータ）。\n'
        '// 並び：[名前, 緯度, 経度, 種類]\n'
        f"export const SHISETSU_FOOD_AS_OF = '{food_at}'\n"
        'export type FoodRow = [string, number, number, string]',
        'SHISETSU_FOOD', 'FoodRow', food)

    print('city', len(city), dict(Counter(r[0] for r in city)))
    print('osm', len(osm), dict(Counter(r[0] for r in osm)))
    print('poi', len(poi), dict(Counter(r[0] for r in poi)))
    print('food', len(food))


if __name__ == '__main__':
    main()
