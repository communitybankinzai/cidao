import { PageShell } from '@/components/layout/PageShell'
import type { Metadata } from 'next'
import { Trash2 } from 'lucide-react'
import { CbiBand } from '@/components/CbiBand'
import { GOMI_AREAS, GOMI_TOWNS } from '@/lib/gomi'
import { GomiPicker } from './_components/GomiPicker'

// ごみの日（2026-12-07・事業主決定A）。くらしの「ごみ」から開く。
// 町名を選ぶと、その地区の収集曜日と「きょう・あした出せるごみ」を出す。選んだ町名はこの端末に覚える。
// データは src/lib/gomi.ts（市の「資源物とごみの分け方・出し方」の表の曜日だけを写したもの）。
// 地区によっては住所の町名と違う曜日の集積所があるので、市のページで確かめる案内を必ず出す。
// ログインしていなくても見られる。サーバーの処理は使わない（静的なページ）。

export const metadata: Metadata = {
  title: 'ごみの日（印西市） | CiDAO',
  description: '印西市の町名を選ぶと、燃やすごみ・燃やさないごみ・有害ごみ・資源物の収集曜日と、きょう・あした出せるごみが分かります。',
}

const TIPS = [
  'ごみは収集日の朝8時30分までに集積所へ出します。',
  '祝日もふだんどおり収集があります。',
  '年末年始（12月31日〜1月3日）は収集がお休みです。',
  '燃やさないごみと有害ごみは、月に2回だけの収集です。',
  '粗大ごみは、前日までに電話での申し込みが必要です。',
]

export default function GomiPage() {
  return (
    <PageShell feature="help">
      <CbiBand
        icon={Trash2}
        eyebrow="CiDAO × CBI くらしの道具"
        title="ごみの日"
        lead="町名を選ぶと、きょう・あした出せるごみと、ふだんの収集曜日が出ます。"
        tips={TIPS}
      >
        <p className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full bg-white/15 px-2.5 py-1">{GOMI_TOWNS.length}の町名</span>
          <span className="rounded-full bg-white/15 px-2.5 py-1">{GOMI_AREAS.length}の収集区域</span>
        </p>
      </CbiBand>

      <GomiPicker />
    </PageShell>
  )
}
