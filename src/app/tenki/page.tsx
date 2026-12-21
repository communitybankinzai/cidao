import { PageShell } from '@/components/layout/PageShell'
import type { Metadata } from 'next'
import { CloudSun } from 'lucide-react'
import { CbiBand } from '@/components/CbiBand'
import { TenkiDetail, TenkiNow } from './_components/TenkiView'
import { TenkiRainNotify } from './_components/TenkiRainNotify'

// 印西のてんき（2026-12-06・事業主決定）。ホームの「あったらいいな」の「てんき」から開く。
// 天気は Open-Meteo を端末から直接読む（CiDAO のサーバーは使わない）。警報・避難の情報は扱わない（防災マップと気象庁へ案内する）。
// 見た目（2026-12-06 事業主指示）：CBI の紺の帯の中に「いま」を大きく出し、帯の下に雨の棒と7日間。

// 帯の「きょうのひとこと」（日替わり）。予報の数字は言わず、使い方とこつだけ
const TIPS = [
  '雨の確率が30％を超えたら、折りたたみのかさがあると安心です。',
  '警報・注意報は、下のリンクから気象庁のページで確かめましょう。',
  '予報は計算による目安です。出かける前にもう一度見ておきましょう。',
  '7日間は横に動かせます。週末の予定を立てるときにどうぞ。',
  '風が強い日は、自転車や洗濯物に気をつけましょう。',
]

export const metadata: Metadata = {
  title: '印西の天気 | CiDAO',
  description: '印西市のいまの天気、この先12時間の雨の確率、7日間の予報。',
}

export default function TenkiPage() {
  return (
    <PageShell feature="help">
      <CbiBand icon={CloudSun} eyebrow="CiDAO × CBI くらしの道具" title="印西の天気" lead="出かける前に、雨の確率と気温をさっと確かめられます。" tips={TIPS}>
        <TenkiNow />
      </CbiBand>

      {/* 雨の前のお知らせのオン・オフ（2026-12-21 事業主決定A：天気のページでその場で切り替える） */}
      <TenkiRainNotify />

      <TenkiDetail />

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
        <p>
          「雨の前のお知らせ」は、
          <a href="https://www.jma.go.jp/bosai/nowc/" target="_blank" rel="noopener noreferrer" className="underline">
            気象庁ホームページ（高解像度降水ナウキャスト）
          </a>
          をもとに、CiDAO が町ごとに判定（加工）しています。出典：気象庁ホームページ。
        </p>
      </div>
    </PageShell>
  )
}
