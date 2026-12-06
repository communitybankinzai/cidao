import { PageShell } from '@/components/layout/PageShell'
import { PageHeader } from '@/components/layout/PageHeader'
import type { Metadata } from 'next'
import { TenkiView } from './_components/TenkiView'

// 印西のてんき（2026-12-06・事業主決定）。ホームの「あったらいいな」の「てんき」から開く。
// 天気は Open-Meteo を端末から直接読む（CiDAO のサーバーは使わない）。警報・避難の情報は扱わない（防災マップと気象庁へ案内する）。

export const metadata: Metadata = {
  title: '印西のてんき | CiDAO',
  description: '印西市のいまの天気、この先12時間の雨の確率、7日間の予報。',
}

export default function TenkiPage() {
  return (
    <PageShell feature="help">
      <PageHeader feature="help" title="印西のてんき" back={{ href: '/', label: 'ホーム' }} compact summary="出かける前に、雨の確率と気温をさっと確かめられます。" />

      <TenkiView />

      <div className="space-y-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        <p>
          警報・注意報や避難の情報は、
          <a href="https://www.jma.go.jp/bosai/warning/#area_type=class20s&area_code=1223100" target="_blank" rel="noopener noreferrer" className="underline">
            気象庁（印西市の警報・注意報）
          </a>
          で確かめてください。
        </p>
        <p>
          天気データ：
          <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline">
            Open-Meteo.com
          </a>
          （
          <a href="https://creativecommons.org/licenses/by/4.0/deed.ja" target="_blank" rel="noopener noreferrer" className="underline">
            CC BY 4.0
          </a>
          ）。予報は計算による目安です。
        </p>
      </div>
    </PageShell>
  )
}
