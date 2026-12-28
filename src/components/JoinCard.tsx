import Link from 'next/link'
import { UserPlus } from 'lucide-react'

/**
 * まだ登録していない人への案内（2026-12-28 事業主決定）。イベントと掲示板のページのいちばん下に置く。
 * 直近30日、イベントを見た人のうちログイン画面へ進んだのは約3%だった（登録すると何ができるかが、見ている所に書かれていなかった）。
 * 呼ぶ側で、ログインしていない人にだけ出す。登録が終わると next のページへ戻る（login-return.ts）
 */
const COPY = {
  event: {
    title: '次のイベントも、見逃さない',
    points: ['新しいイベントのお知らせが届きます（止めることもできます）', '「行く予定」を残したり、イベントを載せたりできます', '「あったらいいな」を提案して、投票できます'],
  },
  board: {
    title: '地域のお店や活動を、応援しませんか',
    points: ['応援やコメントを送れます', '自分のお店や活動のお知らせを、無料で載せられます', '「あったらいいな」を提案して、投票できます'],
  },
} as const

export function JoinCard({ kind, next }: { kind: keyof typeof COPY; next: string }) {
  const { title, points } = COPY[kind]
  return (
    <section
      aria-labelledby="join-card-title"
      data-testid="join-card"
      className="space-y-3 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-5 dark:border-emerald-700 dark:bg-emerald-950/40"
    >
      <h2 id="join-card-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
        {title}
      </h2>
      <p className="text-sm text-slate-700 dark:text-slate-300">CiDAO（シダオ）に登録すると、できることが増えます。</p>
      <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <Link
        href={`/login?next=${encodeURIComponent(next)}`}
        prefetch={false}
        className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#1e3a5f] px-4 text-base font-bold text-white transition hover:bg-[#2a4d7a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:bg-sky-800 dark:hover:bg-sky-700"
      >
        <UserPlus aria-hidden className="size-5" />
        無料で登録する
      </Link>
      <p className="text-center text-xs text-slate-600 dark:text-slate-400">LINEで登録できます。終わると、このページに戻ります。</p>
    </section>
  )
}
