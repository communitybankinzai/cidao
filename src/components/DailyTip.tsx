'use client'

// 日替わりの「きょうのひとこと」。ページは作り置き（静的）なので、日付は開いた端末で決める（サーバーの処理を増やさない）。
// サーバーで作る HTML には出さず、端末で日付が分かってから出す（作り置きの日付で固定されないように）。
import { useSyncExternalStore } from 'react'

const noop = () => () => {}

function todayNumber(): number {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())
  return Number(d.replaceAll('-', ''))
}

export function DailyTip({ tips }: { tips: string[] }) {
  const n = useSyncExternalStore(noop, todayNumber, () => null)
  if (n === null || tips.length === 0) return null
  return (
    <p className="relative mt-3 flex max-w-full items-start gap-2 rounded-xl bg-white/10 px-3 py-2 text-xs leading-relaxed text-white/90 ring-1 ring-white/20">
      <span className="shrink-0 font-bold text-amber-200">きょうのひとこと</span>
      <span>{tips[n % tips.length]}</span>
    </p>
  )
}
