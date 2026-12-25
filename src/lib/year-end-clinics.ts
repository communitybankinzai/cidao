// 年末年始に診療（医科・一般外来）している市内の医療機関（2026-12-25 事業主指示「期間限定でCiDAOに掲載」）。画面は /hospitals。
// もとの資料：印西市「印西市内の医療機関」の【医科】年末年始の診療予定（PDF・令和8年12月20日現在・2026-12-22 掲載）。
// PDF は文字が図形で取り出せないので、マスごとに画像から判定し、拡大した画像を目で見て58件×17日の全部を照らし合わせた。
// 期間（YEAR_END_LAST）を過ぎると、画面から自動で消える。来年使うときは、日付・印・備考・YEAR_END_AS_OF を差し替える。
import { HOSPITALS, type Hospital } from '@/lib/hospitals'
import { jstParts } from '@/lib/jp-holidays'

export const YEAR_END_AS_OF = '2026年12月20日'
export const YEAR_END_FIRST = '2026-12-26'
export const YEAR_END_LAST = '2027-01-11'

const DOW = ['日', '月', '火', '水', '木', '金', '土']

export type YearEndDay = { key: string; label: string; dow: string; red: boolean }

/** 市の表の列（12/26〜1/11 の17日）。red＝日曜・祝日（表の赤い字） */
export const YEAR_END_DAYS: YearEndDay[] = Array.from({ length: 17 }, (_, i) => {
  const t = new Date(Date.UTC(2026, 11, 26 + i))
  const m = t.getUTCMonth() + 1
  const d = t.getUTCDate()
  const w = t.getUTCDay()
  return { key: t.toISOString().slice(0, 10), label: `${m}/${d}`, dow: DOW[w], red: w === 0 || (m === 1 && (d === 1 || d === 11)) }
})

// 1文字が1日（12/26 から順に17日）。a＝午前だけ／p＝午後だけ／b＝午前と午後／-＝印なし
export const YEAR_END_MARKS: Record<string, string> = {
  h01: 'a-a-------b-bba--', // 安孫子内科胃腸科クリニック
  h03: 'a-bb------bbaba--', // 大久保メディカルクリニック
  h04: 'a-b-------pb-pa--', // 皮膚科伊藤医院
  h05: 'a-a-------b-baa--', // 岩井内科クリニック
  h06: 'a-b------bbbaba--', // 斉藤おとな＆こども眼科クリニック
  h07: 'a---------bbbba--', // すこやか内科クリニック印西
  h08: '--ba-----bbbb-b--', // 印西千葉ニュータウン頭痛・脳神経内科クリニック
  h09: 'a-b------a-baaa--', // 木刈クリニック
  h10: 'a--------bbbpba--', // コスモス皮膚科
  h11: 'bab-------bba-ba-', // 斉藤おとな＆こどもクリニック
  h59: 'a---------b-bba--', // すずき小倉台医院
  h12: 'b-bb-----bbbbbb--', // 千葉ニュータウン駅前こどもクリニック
  h13: 'b-bb-----bbbbbb--', // 千葉ニュータウン駅前耳鼻咽喉科クリニック
  h14: 'b-a------bb-bbb--', // 千葉ニュータウン駅前つかだクリニック
  h15: 'b-ba-----bbbbbb--', // 千葉ニュータウン整形外科リハビリテーションクリニック
  h16: 'bbbba------aabbbb', // 千葉れいわ眼科
  h17: 'b-bb-----bb-bbb--', // 豊田眼科
  h18: 'b-ba-----ba-abb--', // 北総メンタルクリニック
  h19: 'a-ba-----bbbbba--', // ラーバン駅前クリニック
  h20: 'b-ba-----bbbbbb--', // 千葉ニュータウンレディースクリニック
  h21: 'a-bb-----bb-bba--', // 牧の里クリニック
  h22: 'bbbb-----bbbbbbbb', // 印西花の丘整形外科
  h23: '-bba----bbb-bb-b-', // 内野診療所
  h24: 'bbbbbbbbbbbbbbbbb', // キャップスクリニック千葉ニュータウン中央
  h25: 'a-ba-----bababa--', // 千葉ニュータウン駅前腎クリニック
  h26: 'a-aa-----aaa-aa--', // 千葉ニュータウンクリニック
  h27: 'p-b------bbb-bp--', // 千葉ニュータウンサザンクリニック
  h28: 'aba-------a--baba', // 千葉ニュータウン中央ヒフ科クリニック
  h29: 'b-b-------bbbbb--', // みらいウィメンズ駅前クリニック
  h30: '--a------a---a---', // いんざいさくらクリニック
  h31: 'b-bb-----bb-bbb--', // 印西循環器内科クリニック
  h32: 'a-b------babbba--', // いんざい腎・泌尿器科クリニック
  h33: '--b------bbbbb---', // いんざい整形外科クリニック
  h34: 'a--------bbbbba--', // いんざい糖尿病・甲状腺クリニック
  h35: 'b-b------bpbb-b--', // スマイル心療内科クリニック
  h36: 'a---------bb-bb--', // 清宮クリニック
  h37: 'a-ba-----bbbbba--', // 千葉新都市ラーバンクリニック
  h38: 'a-a--------baba--', // 千葉北総内科クリニック
  h39: 'b-a------abb-bb--', // つちや耳鼻咽喉科医院
  h40: 'b-a------bbb-bb--', // 奈良整形外科
  h41: 'a-a------babbba--', // 印西そよかぜ内科・呼吸器内科
  h42: 'a-a------bbb-ba--', // はぐくみBaby＆Kid'sクリニック
  h43: 'b--------bb-bbb--', // 牧の原いとうクリニック
  h44: 'a-b------b-bbba--', // 牧の原眼科クリニック
  h45: 'a--------bbb-bapa', // 牧の原なのはな耳鼻咽喉科
  h46: 'bba-------bb-bbb-', // マハナレディースクリニック
  h47: 'b-bba----bbbbbb-b', // みらいウィメンズクリニック
  h48: 'aaba-----bbb-aaaa', // DKスポーツ＆整形クリニック
  h49: '----b----bbb-ba--', // いしばし内科クリニック
  h50: '--aa-----aaaaa---', // 亀谷アイクリニック
  h51: 'b-bb-----bbbbbb--', // 西佐倉印西病院
  h52: 'a-ba-----bb-bba--', // つがねさわ医院
  h53: 'a-aa------aaaaa-a', // 日本医科大学千葉北総病院
  h54: 'b---------bbbbb--', // あんべこどもクリニック
  h55: 'a-a-------bbbba--', // ばんどうクリニック
  h56: '---------bb--ba--', // ふじた皮フ科医院
  h57: 'a-b-------b-bba--', // もとの金城クリニック
  h58: 'b-bb-----bbbbbb--', // 印西総合病院
}

/** 市の表の備考 */
export const YEAR_END_NOTES: Record<string, string> = {
  h23: '12/29〜1/2はオンライン診療もあります',
  h31: '土曜日の受付は14:00まで',
  h48: '完全予約制',
  h50: '予約制',
  h56: '完全予約制・初診はできません',
}

/** 年末年始の時間を自分のサイトで知らせている所（大みそか〜1/2に開いている唯一の所なので、時間まで分かるようにする） */
export const YEAR_END_LINKS: Record<string, string> = { h24: 'https://caps-clinic.jp/chibanewtownchuo/news/newyear-hours/' }

/** 病院マップの一覧に電話が無く、市の年末年始の表にはあるもの */
const EXTRA_TEL: Record<string, string> = { h59: '0476-47-3766' }

/** オンライン診療（市の表の備考「12/29〜1/2 オンライン診療」） */
const ONLINE = { id: 'h23', from: '2026-12-29', to: '2027-01-02' }

export type YearEndClinic = { h: Hospital; tel: string; slot: 'a' | 'p' | 'b'; note: string }

export const YEAR_END_SLOT_LABEL: Record<YearEndClinic['slot'], string> = { a: '午前のみ', p: '午後のみ', b: '午前・午後' }

/** 日本時間の日付（2026-12-26 の形） */
export function jstDayKey(now: Date): string {
  const t = jstParts(now)
  return `${t.y}-${String(t.m).padStart(2, '0')}-${String(t.d).padStart(2, '0')}`
}

/** 掲載する期間か（公開した日から 1/11 の終わりまで） */
export function showsYearEnd(today: string): boolean {
  return today <= YEAR_END_LAST
}

/** 市の表がある日か（この間は、ふだんの曜日の印を自動で選ばない） */
export function inYearEndTable(today: string): boolean {
  return today >= YEAR_END_FIRST && today <= YEAR_END_LAST
}

/** 選べる日（過ぎた日は出さない） */
export function yearEndDaysFrom(today: string): YearEndDay[] {
  return YEAR_END_DAYS.filter((d) => d.key >= today)
}

/** その日に一般外来をしている所（市の表の順） */
export function yearEndClinicsOn(dayKey: string): YearEndClinic[] {
  const i = YEAR_END_DAYS.findIndex((d) => d.key === dayKey)
  if (i < 0) return []
  return Object.entries(YEAR_END_MARKS).flatMap(([id, marks]) => {
    const slot = marks[i]
    const h = HOSPITALS.find((x) => x.id === id)
    if (!h || (slot !== 'a' && slot !== 'p' && slot !== 'b')) return []
    return [{ h, tel: h.tel || EXTRA_TEL[id] || '', slot, note: YEAR_END_NOTES[id] ?? '' }]
  })
}

/** その日に一般外来は無いが、オンライン診療をしている所 */
export function yearEndOnlineOn(dayKey: string): Hospital | null {
  if (dayKey < ONLINE.from || dayKey > ONLINE.to) return null
  if (yearEndClinicsOn(dayKey).some((c) => c.h.id === ONLINE.id)) return null
  return HOSPITALS.find((h) => h.id === ONLINE.id) ?? null
}

/** 小児科だけの所しか無い日か（大人が間違えて行かないように、画面ではっきり書く） */
export function onlyPediatrics(list: YearEndClinic[]): boolean {
  return list.length > 0 && list.every((c) => c.h.dept.every((d) => d.includes('小児')))
}
