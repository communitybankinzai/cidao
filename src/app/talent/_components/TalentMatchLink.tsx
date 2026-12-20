// AI のマッチング相談（/match?mode=members＝メンバーを探す）への入り口（2026-12-20 事業主決定B「人材ページにも」）。
// 2026-11-06 の使用量削減で、この画面の説明文からリンクを外していたもの。団体ページの OrgMatchLink と同じ形。
// 色とアイコンは /match の見出しと同じ（features.ts の match）。
import Link from 'next/link'
import { Bot, ChevronRight } from 'lucide-react'

export default function TalentMatchLink() {
  return (
    <Link
      href="/match?mode=members"
      prefetch={false}
      className="flex items-center gap-3 rounded-xl border border-cyan-200 dark:border-cyan-900 bg-cyan-50/70 dark:bg-cyan-950/30 px-4 py-3 transition hover:border-cyan-400 hover:bg-cyan-100/70 dark:hover:bg-cyan-900/40"
    >
      <Bot aria-hidden className="size-6 shrink-0 text-cyan-700 dark:text-cyan-400" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-bold text-slate-900 dark:text-slate-100">AIに相談して人材をさがす</span>
        <span className="block text-sm text-slate-600 dark:text-slate-400">
          「チラシのデザインを手伝ってくれる人は？」のように話しかけると、合いそうなメンバーを挙げます。
        </span>
      </span>
      <ChevronRight aria-hidden className="size-5 shrink-0 text-cyan-700 dark:text-cyan-400" />
    </Link>
  )
}
