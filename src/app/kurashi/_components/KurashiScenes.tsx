'use client'

// くらしの場面タブ（2026-12-06・CBI基調に作り直し）。場面を1つ選ぶと、その場面の公式ページを番号つきの手順で出す。
// 一度に1場面だけ出して縦に長くしない（スマホで迷わない）。選んだ場面は URL の #move などに残るので、戻る・共有ができる。
import { useSyncExternalStore } from 'react'
import { ArrowRight, ArrowUpRight, Baby, ChevronRight, Compass, HandCoins, House, Recycle, type LucideIcon } from 'lucide-react'
import { CBI_NAVY } from '@/components/CbiBand'

/** internal: true は CiDAO の中のページ（同じタブで開く）。それ以外は市のページ（city を頭に付けて新しいタブ） */
export type KurashiItem = { label: string; path: string; note?: string; internal?: boolean }
export type KurashiSection = { id: string; icon: 'move' | 'child' | 'support' | 'gomi' | 'other'; tab: string; title: string; lead: string; items: KurashiItem[] }

const ICONS: Record<KurashiSection['icon'], LucideIcon> = {
  move: House,
  child: Baby,
  support: HandCoins,
  gomi: Recycle,
  other: Compass,
}

function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function KurashiScenes({ sections, city }: { sections: KurashiSection[]; city: string }) {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => '')
  const idx = Math.max(0, sections.findIndex((s) => s.id === hash))
  const cur = sections[idx]
  const next = sections[(idx + 1) % sections.length]
  const go = (id: string) => {
    // 履歴に積むので「戻る」で前の場面に戻れる。pushState は hashchange を出さないので自分で知らせる
    window.history.pushState(null, '', `#${id}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }

  return (
    <div className="space-y-4">
      <nav aria-label="場面を選ぶ" className="sticky top-0 z-10 -mx-4 bg-slate-50/95 px-4 py-2 backdrop-blur dark:bg-slate-950/95">
        <ul className="grid grid-cols-5 gap-1.5">
          {sections.map((s) => {
            const Icon = ICONS[s.icon]
            const on = s.id === cur.id
            return (
              <li key={s.id}>
                <button
                  type="button"
                  data-instant="true"
                  aria-pressed={on}
                  onClick={() => go(s.id)}
                  className={`flex min-h-16 w-full flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-2 text-[11px] font-semibold leading-tight transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                    on
                      ? 'border-transparent text-white shadow-sm dark:ring-2 dark:ring-sky-400/70'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                  style={on ? { background: CBI_NAVY } : undefined}
                >
                  <Icon aria-hidden className="size-5" strokeWidth={1.75} />
                  {s.tab}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      <section aria-labelledby="kurashi-scene" className="space-y-3">
        <div className="rounded-2xl border-l-4 bg-white p-4 dark:bg-slate-900" style={{ borderColor: CBI_NAVY }}>
          <p className="text-[11px] font-semibold tracking-[0.2em] text-slate-500 dark:text-slate-400">
            場面 {idx + 1} / {sections.length}・{cur.items.length}件
          </p>
          <h2 id="kurashi-scene" className="mt-0.5 text-lg font-bold text-slate-900 dark:text-slate-50">
            {cur.title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{cur.lead}</p>
        </div>

        <ol className="relative space-y-2 pl-11">
          <span aria-hidden className="absolute top-3 bottom-3 left-[17px] w-0.5 rounded bg-slate-200 dark:bg-slate-700" />
          {cur.items.map((it, i) => (
            <li key={it.path} className="relative">
              <span
                aria-hidden
                className="absolute top-1/2 -left-11 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-sm font-bold text-white tabular-nums dark:border-slate-950"
                style={{ background: CBI_NAVY }}
              >
                {i + 1}
              </span>
              <a
                href={it.internal ? it.path : `${city}${it.path}`}
                {...(it.internal ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                className="flex min-h-14 items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-slate-900 ring-1 ring-slate-200 transition hover:ring-2 hover:ring-[#17324F] dark:bg-slate-900 dark:text-slate-100 dark:ring-slate-700 dark:hover:ring-sky-400"
              >
                <span className="flex flex-col">
                  <span className="text-sm font-semibold leading-snug">{it.label}</span>
                  {it.note ? <span className="text-xs text-slate-500 dark:text-slate-400">{it.note}</span> : null}
                </span>
                {it.internal ? (
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-slate-400" />
                ) : (
                  <ArrowUpRight aria-label="市のページを新しいタブで開く" className="size-4 shrink-0 text-slate-400" />
                )}
              </a>
            </li>
          ))}
        </ol>

        <button
          type="button"
          data-instant="true"
          onClick={() => {
            go(next.id)
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}
          className="flex min-h-12 w-full items-center justify-between rounded-2xl border border-dashed border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:border-slate-500 dark:border-slate-700 dark:text-slate-200"
        >
          <span>
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">つぎの場面 </span>
            {next.title}
          </span>
          <ArrowRight aria-hidden className="size-4" />
        </button>
      </section>
    </div>
  )
}
