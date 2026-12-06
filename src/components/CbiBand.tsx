// CBI 基調の見出しの帯（2026-12-06・事業主指示「CBI基調・見ていて飽きない・inzai-navi と違う見せ方」）。
// 紺（CBI の SNS 見出しの帯と同じ #17324F）の地に白文字。右下に印旛沼の波の線を薄く敷く。
// 「ひとこと」は日付で入れ替わる（DailyTip・開いた端末の日付で選ぶ）。くらし・しせつ・てんき の3ページで使う。
import Link from 'next/link'
import { ChevronLeft, type LucideIcon } from 'lucide-react'
import { DailyTip } from './DailyTip'

export const CBI_NAVY = '#17324F'

export function CbiBand({
  icon: Icon,
  eyebrow,
  title,
  lead,
  tips,
  children,
}: {
  icon: LucideIcon
  eyebrow: string
  title: string
  lead: string
  /** 日替わりの「ひとこと」の候補（日付で1つ選ぶ） */
  tips?: string[]
  /** 帯の下端に置く数字など */
  children?: React.ReactNode
}) {
  return (
    <header className="relative overflow-hidden rounded-3xl px-5 pt-3 pb-5 text-white shadow-sm" style={{ background: CBI_NAVY }}>
      <svg aria-hidden viewBox="0 0 400 120" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full opacity-[0.16]">
        <path d="M0 70 Q50 50 100 70 T200 70 T300 70 T400 70" fill="none" stroke="white" strokeWidth="2" />
        <path d="M0 88 Q50 68 100 88 T200 88 T300 88 T400 88" fill="none" stroke="white" strokeWidth="2" />
        <path d="M0 106 Q50 86 100 106 T200 106 T300 106 T400 106" fill="none" stroke="white" strokeWidth="2" />
      </svg>
      <Link href="/" className="relative -ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm text-white/80 hover:text-white hover:underline">
        <ChevronLeft aria-hidden className="size-4" />
        ホーム
      </Link>
      <div className="relative mt-1 flex items-start gap-3">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white/12 ring-1 ring-white/25">
          <Icon className="size-6" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-[0.25em] text-white/70">{eyebrow}</p>
          <h1 className="text-xl font-bold leading-snug md:text-2xl">{title}</h1>
        </div>
      </div>
      <p className="relative mt-2 text-sm leading-relaxed text-white/85">{lead}</p>
      {tips ? <DailyTip tips={tips} /> : null}
      {children ? <div className="relative mt-3">{children}</div> : null}
    </header>
  )
}
