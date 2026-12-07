# -*- coding: utf-8 -*-
"""病院マップの診療時間（src/lib/hospital-hours.ts）を作る（2026-12-07 事業主決定A「国のデータの時間を注意つきで載せる」）。

使い方: python scripts/build-hospital-hours.py <医療情報ネットのzipを置いたフォルダ>
  要るzip（厚生労働省「医療情報ネット」オープンデータ）:
    01-1_hospital_facility_info.zip / 02-1_clinic_facility_info.zip / 03-1_dental_facility_info.zip（施設）
    01-2_hospital_speciality_hours.zip / 02-2_clinic_speciality_hours.zip / 03-2_dental_speciality_hours.zip（診療科・診療時間）
対応づけ: src/lib/hospitals.ts の名前を、国の正式名称・略称と照らす（法人名の前置きは外す）。
  住所だけでは対応づけない（同じ建物に別の医院が多く、違う医院の時間を出してしまうため）。名前が違う所は ALIAS に手で足す。
出すもの: 医療機関ごとに、同じ時間割の診療科をまとめた組（多い順）。曜日は 月火水木金土日祝 の8つ。「9:00–12:00 / 15:00–18:00」の形。
"""
import csv, io, json, math, os, re, sys, unicodedata, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZDIR = sys.argv[1] if len(sys.argv) > 1 else 'C:/Temp/oneoff/iryo'
DAYS = ['月', '火', '水', '木', '金', '土', '日', '祝']
# 市の一覧と国のデータで名前の書き方が違うもの（id → 国のID）
ALIAS = {'h46': '1221226193900'}  # マハナレディースクリニック ＝ ｍａｈａｎａ　ｌａｄｉｅｓ’　ｃｌｉｎｉｃ

src = open(os.path.join(ROOT, 'src/lib/hospitals.ts'), encoding='utf-8').read()
H = [dict(id=m[1], name=m[2], kind=m[3], lat=float(m[4]), lon=float(m[5]))
     for m in re.finditer(r"\{ id: '([hd]\d+)', name: \"([^\"]+)\", kind: [\"']([^\"']+)[\"'].*?lat: ([\d.]+), lon: ([\d.]+)", src)]

def rows(zname):
    zf = zipfile.ZipFile(os.path.join(ZDIR, zname))
    return csv.DictReader(io.TextIOWrapper(zf.open(zf.namelist()[0]), encoding='utf-8-sig'))

nat, as_of = [], ''
for z, k in [('01-1_hospital_facility_info.zip', '医科'), ('02-1_clinic_facility_info.zip', '医科'), ('03-1_dental_facility_info.zip', '歯科')]:
    as_of = as_of or re.search(r'(\d{8})', zipfile.ZipFile(os.path.join(ZDIR, z)).namelist()[0])[1]
    for r in rows(z):
        if '印西市' in r['所在地']:
            try:
                la, lo = float(r['所在地座標（緯度）']), float(r['所在地座標（経度）'])
            except ValueError:
                la = lo = 0.0
            nat.append(dict(id=r['ID'], name=r['正式名称'], short=r['略称'], lat=la, lon=lo, kind=k))

def norm(s):
    s = unicodedata.normalize('NFKC', s).lower().replace('’', "'")
    s = re.sub(r'(医療法人社団|医療法人財団|社会医療法人|医療法人|一般財団法人|公益財団法人|学校法人)[^\s]*?会\s', '', s)
    s = re.sub(r'^(医療法人社団|医療法人財団|社会医療法人|医療法人)\S*?会', '', s)
    return re.sub(r"[\s・'&]", '', s)

def dist(a, b):
    return 1e9 if not b['lat'] else math.hypot((a['lat'] - b['lat']) * 111000, (a['lon'] - b['lon']) * 91000)

match = {}
for h in H:
    if h['id'] in ALIAS:
        match[h['id']] = ALIAS[h['id']]
        continue
    hn = norm(h['name'])
    cands = [x for x in nat if (h['kind'] == '歯科') == (x['kind'] == '歯科')]
    hit = [x for x in cands if hn in (norm(x['name']), norm(x['short'] or '')) or hn in norm(x['name'])
           or (len(norm(x['short'] or '')) >= 4 and norm(x['short']) in hn)]
    if hit:
        match[h['id']] = sorted(hit, key=lambda x: dist(h, x))[0]['id']

want = set(match.values())
by = {}
for z in ['01-2_hospital_speciality_hours.zip', '02-2_clinic_speciality_hours.zip', '03-2_dental_speciality_hours.zip']:
    for r in rows(z):
        if r['ID'] in want:
            by.setdefault(r['ID'], []).append(r)

def t(s):
    return re.sub(r'^0(\d):', r'\1:', s)

out = {}
for hid, nid in match.items():
    per = {}
    for r in by.get(nid, []):
        dep = r['診療科目名'].strip()
        for i, d in enumerate(DAYS):
            a, b = r[f'{d}_診療開始時間'].strip(), r[f'{d}_診療終了時間'].strip()
            if a and b:
                per.setdefault(dep, [[] for _ in DAYS])[i].append((a, b))
    groups = {}
    for dep, days in per.items():
        key = tuple(' / '.join(f'{t(a)}–{t(b)}' for a, b in sorted(set(x))) for x in days)
        if any(key):
            groups.setdefault(key, []).append(dep)
    if groups:
        out[hid] = [{'d': deps, 't': list(k)} for k, deps in sorted(groups.items(), key=lambda kv: -len(kv[1]))]

y, mo, da = as_of[:4], int(as_of[4:6]), int(as_of[6:8])
lines = [
    '// 病院マップの診療時間（2026-12-07 事業主決定A「国のデータの時間を注意つきで載せる」）。',
    '// scripts/build-hospital-hours.py が作る。手で直さない。もとの資料：厚生労働省「医療情報ネット」オープンデータ（CC BY 4.0）の診療科・診療時間。',
    '// d＝同じ時間割の診療科、t＝曜日（月火水木金土日祝）ごとの診療時間（空は休み、またはデータなし）。組は診療科の多い順。',
    f"export const HOSPITAL_HOURS_AS_OF = '{y}年{mo}月{da}日'",
    "export const HOSPITAL_HOURS_DAYS = ['月', '火', '水', '木', '金', '土', '日', '祝'] as const",
    'export type HospitalHoursGroup = { d: string[]; t: string[] }',
    'export const HOSPITAL_HOURS: Record<string, HospitalHoursGroup[]> = {',
]
for hid in sorted(out, key=lambda k: (k[0], int(k[1:]))):
    lines.append(f'  {hid}: {json.dumps(out[hid], ensure_ascii=False)},')
lines.append('}')
open(os.path.join(ROOT, 'src/lib/hospital-hours.ts'), 'w', encoding='utf-8', newline='\n').write('\n'.join(lines) + '\n')
print(f'医療機関 {len(H)} 件 / 国のデータと対応 {len(match)} 件 / 診療時間あり {len(out)} 件（{y}年{mo}月{da}日時点）')
