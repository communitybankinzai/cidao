import { PageShell } from '@/components/layout/PageShell'
import type { Metadata } from 'next'
import { MapPinned } from 'lucide-react'
import { CbiBand } from '@/components/CbiBand'
import { ShisetsuMap } from './_components/ShisetsuMap'
import Link from 'next/link'
import { GOURMET_MAP_URL } from '@/lib/cbi-site-urls'
import { SHISETSU_AS_OF, SHISETSU_CATS, countByCat } from '@/lib/shisetsu'
import { SHISETSU_POI_FETCHED } from '@/lib/shisetsu-poi'

// しせつマップ（2026-12-06・事業主決定）。ホームの「あったらいいな」の「しせつ」から開く。
// 印西市のオープンデータ（市の施設・保育園・学童・文化財・オストメイトトイレ・駐輪場）と、
// OpenStreetMap（公園・コンビニ・スーパー・郵便局/ATM・ガソリンスタンド・トイレ）を1枚の地図にまとめた。
// 2026-12-07（事業主決定A「公式とOSMで広げる」）：介護（市のデータ＋地理院で位置）・病院と歯科（病院マップ）・飲食（食レポマップ）・
// OpenPOI（Overture など。名前で種類が分かるものだけ）を足し、「市の施設／医療・介護／まちのお店」の3つに分けた。
// データの作り直しは scripts/build-shisetsu.py。営業時間・料金は載せない（古い情報を見て行くと害になるため）。
// ログインしていなくても見られる。サーバーの処理は使わない（静的なページ）。
// 見た目（2026-12-06 事業主指示）：CBI の紺の帯＋地図が主役。帯の「ひとこと」は件数と使い方から日替わり。

export const metadata: Metadata = {
  title: '施設マップ（印西市） | CiDAO',
  description: '印西市の市役所・保育園・病院・介護・公園・飲食店・美容室・習い事など約1,300か所を、種類を選んで地図でさがせます。',
}

export default function ShisetsuPage() {
  const counts = countByCat()
  const total = SHISETSU_CATS.reduce((n, c) => n + counts[c.key], 0)
  // 「きょうのひとこと」：種類ごとの件数（データから数える）と、使い方のこつ
  const tips = [
    ...SHISETSU_CATS.map((c) => `「${c.label}」は ${counts[c.key]}か所を地図に出せます。`),
    '点を押すと、電話のボタンと道順が出ます。',
    '「一覧で見る」を開くと、名前から選んで地図に出せます。',
    '閉店・移転したお店が残っていることがあります。行く前に確かめましょう。',
  ]
  return (
    <PageShell feature="help">
      <CbiBand icon={MapPinned} eyebrow="CiDAO × CBI くらしの道具" title="施設マップ" lead="さがしたい種類を選ぶと、地図に点で出ます。点を押すと電話と道順が出ます。" tips={tips}>
        <p className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full bg-white/15 px-2.5 py-1">{SHISETSU_CATS.length}種類</span>
          <span className="rounded-full bg-white/15 px-2.5 py-1">あわせて {total}か所</span>
        </p>
      </CbiBand>

      <ShisetsuMap />

      <div className="space-y-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        <p>
          市の施設は、
          <a href="https://www.city.inzai.lg.jp/0000004803.html" target="_blank" rel="noopener noreferrer" className="underline">
            印西市オープンデータ
          </a>
          （{SHISETSU_AS_OF}・
          <a href="https://creativecommons.org/licenses/by/4.0/deed.ja" target="_blank" rel="noopener noreferrer" className="underline">
            CC BY 4.0
          </a>
          ）を加工して作りました（種類のまとめ直し、位置の明らかな誤り1件の修正）。介護の事業所は、市のデータに位置が無いため、住所から
          <a href="https://msearch.gsi.go.jp/" target="_blank" rel="noopener noreferrer" className="underline">
            国土地理院の住所検索
          </a>
          で位置を付けました。
        </p>
        <p>
          病院・診療所・歯科は、CiDAO の
          <Link href="/hospitals" className="underline">
            病院マップ
          </Link>
          と同じデータです。飲食店は、CBI の
          <a href={GOURMET_MAP_URL} target="_blank" rel="noopener noreferrer" className="underline">
            印西 食レポマップ
          </a>
          のお店です。
        </p>
        <p>
          公園・お店などは、
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
            © OpenStreetMap contributors
          </a>
          （ODbL・2026年12月7日に取得）と、
          <a href="https://openpoiapi.com/attribution.html" target="_blank" rel="noopener noreferrer" className="underline">
            OpenPOI API
          </a>
          （Overture Maps Foundation ほか・{SHISETSU_POI_FETCHED}に取得。名前で種類が分かるものだけを使用）です。機械で集めた情報なので、閉店・移転したお店が残っていることがあります。
        </p>
        <p>営業時間・料金・空き状況は載せていません。行く前に、施設に電話やホームページで確かめてください。</p>
      </div>
    </PageShell>
  )
}
