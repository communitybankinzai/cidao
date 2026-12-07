import { PageShell } from '@/components/layout/PageShell'
import type { Metadata } from 'next'
import { ArrowUpRight, Phone, ShieldAlert } from 'lucide-react'
import { CbiBand, CBI_NAVY } from '@/components/CbiBand'
import { BouhanMap } from './_components/BouhanMap'
import { ACCIDENT_YEARS, THEFT_TOTAL, THEFT_YEARS, accidentsOf, wareki } from '@/lib/bouhan'

// 防犯マップ（2026-12-07）。発案は運営メンバー。CiDAO の提案（議論・投票）を経て公開する（事業主決定A）。
// 子育て世帯の「過去の不審者情報や車の事故がわかる地図がほしい」という声から。
// ①通報・相談の窓口 ②公式の情報への案内 ③町ごとの盗難の件数 ④人身事故の地点。
// 不審者情報は載せない（県警の公式の地図がある。うわさ・人違いで人を傷つけないため）。会員からの不審者の投稿も受けない。
// 窓口の番号は 2026-12-07 に県警・市の公式ページを開いて確かめた。データの作り直しは scripts/build-bouhan.py（年1回）。
// ログインしていなくても見られる。サーバーの処理は使わない（静的なページ）。

export const metadata: Metadata = {
  title: '防犯マップ（印西市） | CiDAO',
  description: '印西市の人身事故が起きた地点と、町ごとの盗難の件数を地図で見られます。110番・警察相談・印西警察署・市の防犯の窓口もまとめました。',
}

type Contact = { what: string; name: string; tel?: string; telLabel?: string; note?: string; url?: string }

const CONTACTS: Contact[] = [
  { what: '事件・事故・身の危険を感じたら', name: '警察', tel: '110', telLabel: '110番', note: 'ためらわずに。' },
  {
    what: '急がないけれど警察に相談したい',
    name: '千葉県警 相談サポートコーナー',
    tel: '#9110',
    telLabel: '#9110',
    note: '平日 8:30〜17:15（043-227-9110）',
    url: 'https://www.police.pref.chiba.jp/kohoka/window_consultation-total_01.html',
  },
  {
    what: '近くの警察署',
    name: '印西警察署',
    tel: '0476-42-0110',
    telLabel: '0476-42-0110',
    note: '印西市大森2514番地13',
    url: 'https://www.police.pref.chiba.jp/police_department/inzai/index.html',
  },
  {
    what: '子どもへの声かけなど、不審な人を見かけたら',
    name: '千葉県警「あなたの町の不審者情報をお寄せ下さい」',
    note: 'いま危ないときは 110番へ。',
    url: 'https://www.police.pref.chiba.jp/seisoka/mail_point03.html',
  },
  {
    what: '防犯灯・市民安全情報のこと',
    name: '印西市 市民活動推進課 防犯対策係',
    tel: '0476-33-4435',
    telLabel: '0476-33-4435',
    url: 'https://www.city.inzai.lg.jp/category/1-5-15-0-0.html',
  },
]

const OFFICIAL = [
  { name: '千葉県警「くらしの安全マップ」', desc: '不審者・犯罪・交通事故を、県警が地図で出しています。', url: 'https://www.police.pref.chiba.jp/seisoka/safe-life_gis.html' },
  { name: 'ちば安全・安心メール', desc: '警察署ごとに、不審者や犯罪の情報がメールで届きます。', url: 'https://www.police.pref.chiba.jp/mailmagazine/index.html' },
  { name: '印西市「市民安全情報」', desc: '地区別の犯罪の発生状況や、「こども110番の家」のお知らせ。', url: 'https://www.city.inzai.lg.jp/category/1-5-15-0-0.html' },
]

function telHref(tel: string): string {
  // 「#9110」の # は URL では %23 にする
  return `tel:${tel.replace('#', '%23').replace(/[^0-9%]/g, '')}`
}

export default function BouhanPage() {
  const lastT = THEFT_YEARS[THEFT_YEARS.length - 1]
  const lastA = ACCIDENT_YEARS[ACCIDENT_YEARS.length - 1]
  const accLast = accidentsOf('latest')
  const tips = [
    `${wareki(lastT)}（${lastT}年）、印西市内の盗難は ${THEFT_TOTAL[lastT]}件。いちばん多いのは自転車盗です。`,
    `${lastA}年、印西市内の人身事故は ${accLast.length}件。そのうち歩行者がかかわるものは ${accLast.filter((a) => a.who === 0).length}件。`,
    '自転車は、短い時間でも鍵をかけましょう。',
    '「歩行者」を選ぶと、通学路で気をつけたい場所が見えてきます。',
    '不審な人を見かけて、いま危ないと感じたら、ためらわずに110番へ。',
  ]
  return (
    <PageShell feature="help">
      <CbiBand icon={ShieldAlert} eyebrow="CiDAO × CBI くらしの道具" title="防犯マップ" lead="事故が起きた場所と、町ごとの盗難の件数を地図で見られます。困ったときの連絡先もまとめました。" tips={tips} />

      <section aria-labelledby="bouhan-contacts" className="space-y-2">
        <h2 id="bouhan-contacts" className="text-base font-bold text-slate-900 dark:text-slate-50">
          困ったとき・見かけたとき
        </h2>
        <ul className="space-y-2">
          {CONTACTS.map((c) => (
            <li key={c.name} className="rounded-2xl border-l-4 bg-white p-3 dark:bg-slate-900" style={{ borderColor: CBI_NAVY }}>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{c.what}</p>
              <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-50">{c.name}</p>
              {c.note ? <p className="text-xs text-slate-600 dark:text-slate-300">{c.note}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                {c.tel ? (
                  <a href={telHref(c.tel)} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-white" style={{ background: CBI_NAVY }}>
                    <Phone aria-hidden className="size-4" />
                    {c.telLabel}
                  </a>
                ) : null}
                {c.url ? (
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-300 px-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-200"
                  >
                    公式ページ
                    <ArrowUpRight aria-hidden className="size-4" />
                  </a>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="bouhan-official" className="space-y-2">
        <h2 id="bouhan-official" className="text-base font-bold text-slate-900 dark:text-slate-50">
          不審者の情報は、公式の地図とメールで
        </h2>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          CiDAO には不審者の情報は載せません。うわさや人違いで、だれかを傷つけないためです。最新の情報は、県警と市の公式の窓口で確かめてください。
        </p>
        <ul className="space-y-2">
          {OFFICIAL.map((o) => (
            <li key={o.name}>
              <a
                href={o.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-14 items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-slate-200 transition hover:ring-2 hover:ring-[#17324F] dark:bg-slate-900 dark:ring-slate-700 dark:hover:ring-sky-400"
              >
                <span className="flex flex-col">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{o.name}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{o.desc}</span>
                </span>
                <ArrowUpRight aria-label="新しいタブで開く" className="size-4 shrink-0 text-slate-400" />
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="bouhan-map" className="space-y-2">
        <h2 id="bouhan-map" className="text-base font-bold text-slate-900 dark:text-slate-50">
          地図で見る
        </h2>
        <BouhanMap />
      </section>

      <div className="space-y-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        <p>
          人身事故は、
          <a href="https://www.npa.go.jp/publications/statistics/koutsuu/opendata/index_opendata.html" target="_blank" rel="noopener noreferrer" className="underline">
            警察庁「交通事故統計オープンデータ」
          </a>
          （{ACCIDENT_YEARS[0]}〜{lastA}年・公共データ利用規約 第1.0版）から、印西市内で起きたものを取り出して地図にしました（加工）。けが人や亡くなった方が出た事故だけで、物だけが壊れた事故は入っていません。
        </p>
        <p>
          盗難は、
          <a href="https://www.police.pref.chiba.jp/seisoka/safe-life_publicspace-statistics_00002.html" target="_blank" rel="noopener noreferrer" className="underline">
            千葉県警「犯罪発生情報のオープンデータ」
          </a>
          （{wareki(THEFT_YEARS[0])}〜{wareki(lastT)}・7種類）を町丁目ごとに数え、町の位置を
          <a href="https://msearch.gsi.go.jp/" target="_blank" rel="noopener noreferrer" className="underline">
            国土地理院の住所検索
          </a>
          で付けました（加工）。丸の位置は町の代表の位置で、起きた場所そのものではありません。
        </p>
        <p>この地図は、市民団体 Community Bank Inzai（CBI）が公開データをもとに作ったものです。警察・国・印西市が作ったものではありません。データは年に1回入れ替えます。</p>
      </div>
    </PageShell>
  )
}
