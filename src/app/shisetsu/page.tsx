import { PageShell } from '@/components/layout/PageShell'
import { PageHeader } from '@/components/layout/PageHeader'
import type { Metadata } from 'next'
import { ShisetsuMap } from './_components/ShisetsuMap'
import { SHISETSU_AS_OF } from '@/lib/shisetsu'

// しせつマップ（2026-12-06・事業主決定）。ホームの「あったらいいな」の「しせつ」から開く。
// 印西市のオープンデータ（市の施設・保育園・学童・文化財・オストメイトトイレ・駐輪場）と、
// OpenStreetMap（公園・コンビニ・スーパー・郵便局/ATM・ガソリンスタンド・トイレ）を1枚の地図にまとめた。
// データの作り直しは scripts/build-shisetsu.py。営業時間・料金は載せない（古い情報を見て行くと害になるため）。
// ログインしていなくても見られる。サーバーの処理は使わない（静的なページ）。

export const metadata: Metadata = {
  title: 'しせつマップ（印西市） | CiDAO',
  description: '印西市の市役所・保育園・学童・図書館・公園・コンビニなどを、種類を選んで地図でさがせます。',
}

export default function ShisetsuPage() {
  return (
    <PageShell feature="help">
      <PageHeader
        feature="help"
        title="しせつマップ（印西市）"
        back={{ href: '/', label: 'ホーム' }}
        compact
        summary="さがしたい種類のアイコンを押すと、地図に点で出ます。点を押すと電話と道順が出ます。"
      />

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
          ）を加工して作りました（種類のまとめ直し、位置の明らかな誤り1件の修正）。
        </p>
        <p>
          公園・お店・トイレなどは、
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
            © OpenStreetMap contributors
          </a>
          （ODbL・2026年12月6日に取得）です。閉店・移転したお店が残っていることがあります。
        </p>
        <p>営業時間・料金・空き状況は載せていません。行く前に、施設に電話やホームページで確かめてください。</p>
      </div>
    </PageShell>
  )
}
