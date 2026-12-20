'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  Bell,
  Bug,
  Building2,
  CalendarCheck,
  CalendarDays,
  CircleHelp,
  House,
  Megaphone,
  Menu as MenuIcon,
  PenLine,
  ShieldAlert,
  Smartphone,
  UserRound,
  Users,
  Utensils,
  Vote,
  type LucideIcon,
} from 'lucide-react'
import { Sheet } from '@/components/ui/sheet'
import { DISASTER_MAP_URL, GOURMET_MAP_URL } from '@/lib/cbi-site-urls'

/**
 * 画面下に固定する主要導線のタブ。
 *
 * これまで全ページ共通の導線は左上の「ホーム」ボタンだけで、
 * 団体・イベント・FreeFree へ移るにはいったんトップへ戻る必要があった。
 * 親指の届く下端に常設し、1タップで主要ページへ移れるようにする。
 *
 * 5枠に入りきらないものは「メニュー」のシートへ入れる（Sheet）。
 */
const TABS: { href: string; icon: LucideIcon; label: string }[] = [
  { href: '/', icon: House, label: 'ホーム' },
  { href: '/orgs', icon: Building2, label: '団体' },
  { href: '/events', icon: CalendarDays, label: '予定' },
  { href: '/freefree', icon: Megaphone, label: '掲示板' },
]

/** 「メニュー」を開くと出る導線。下タブに入らないものをここへ集約する */
const MENU_GROUPS: {
  title: string
  // external：CiDAO の外のページ（CBI サイト）。新しいタブで開く（2026-11-13）
  items: { href: string; icon: LucideIcon; label: string; note: string; external?: boolean }[]
}[] = [
  {
    title: 'さがす・参加する',
    items: [
      { href: GOURMET_MAP_URL, icon: Utensils, label: 'グルメ', note: '食レポマップ（地域のお店を応援）・新しいタブで開く', external: true },
      { href: DISASTER_MAP_URL, icon: ShieldAlert, label: '防災', note: '防災マップ（CBIの試作）・新しいタブで開く', external: true },
      { href: '/proposals', icon: Vote, label: '提案・投票する', note: 'まちへの提案を見る・投票する' },
      { href: '/talent', icon: Users, label: '人材をさがす', note: '登録メンバーのPRを見る' },
      { href: '/chousei', icon: CalendarCheck, label: '日程調整', note: '候補の日時に ○△× を集める（答える人はログイン不要）' },
    ],
  },
  {
    title: '自分のこと',
    items: [
      { href: '/me', icon: UserRound, label: 'マイページ', note: '登録内容・受け取った声がけ' },
      { href: '/me/talent', icon: PenLine, label: 'PR（自己紹介）を作る', note: 'できること・興味を登録する' },
      { href: '/notifications', icon: Bell, label: '通知', note: '届いたお知らせの一覧' },
    ],
  },
  {
    title: '使い方・その他',
    items: [
      { href: '/help', icon: CircleHelp, label: '使い方ヘルプ', note: '通知の受け取り方・止め方' },
      { href: '/install', icon: Smartphone, label: 'ホーム画面に追加', note: 'アプリのように使う' },
      { href: '/bug-report', icon: Bug, label: '運営に相談・不具合を知らせる', note: '使い方の質問・おかしい動きの報告' },
    ],
  },
]

/** 文字を入れる欄・一覧（キーボードや選択の輪が出るもの）か */
function isTypingTarget(el: Element | null): boolean {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  if (el instanceof HTMLInputElement) {
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden'].includes(el.type)
  }
  return el instanceof HTMLElement && el.isContentEditable
}

/**
 * スマホで文字を入れている間は、下のタブを隠す。
 *
 * キーボードが出ると、fixed のタブがキーボードのすぐ上に浮き、そこにある候補のボタンに重なる。
 * バス停の候補を押したつもりで「ホーム」「予定」を押してしまい、別の画面に飛んでいた（2026-12-13 事業主指摘）。
 * 欄から離れたあとは少し待ってから戻す（候補を押したその指でタブを押さないように・キーボードが閉じきるのを待つ）。
 * 指で操作する端末だけ。パソコンではキーボードが画面を覆わないので隠さない。
 */
function useHideWhileTyping(): boolean {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) return
    let timer: number | undefined
    const onIn = (e: FocusEvent) => {
      if (!isTypingTarget(e.target as Element)) return
      window.clearTimeout(timer)
      setTyping(true)
    }
    const onOut = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!isTypingTarget(document.activeElement)) setTyping(false)
      }, 400)
    }
    document.addEventListener('focusin', onIn)
    document.addEventListener('focusout', onOut)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('focusin', onIn)
      document.removeEventListener('focusout', onOut)
    }
  }, [])
  return typing
}

export function BottomNav() {
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const typing = useHideWhileTyping()

  // 管理画面は専用のタブUIを持つため、下タブは出さない
  if (pathname.startsWith('/admin')) return null

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/')

  const menuActive = !TABS.some((t) => isActive(t.href))

  return (
    <>
      {/* タブは fixed で浮いているため、ページ末尾がタブの下に隠れないよう同じ高さを空ける */}
      <div
        aria-hidden
        className="shrink-0"
        style={{ height: 'calc(3.5rem + env(safe-area-inset-bottom))' }}
      />
      <nav
        aria-label="主要メニュー"
        hidden={typing}
        data-testid="bottom-nav"
        className="fixed bottom-0 inset-x-0 z-50 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
        // iPhone で下スクロール中にタブが画面の途中に浮く不具合の対策。
        // backdrop-filter（ぼかし）は fixed 要素の位置ズレを起こしやすいので使わず、
        // translateZ で独立した合成レイヤーにして、ツールバーの伸縮に追従させる。
        style={{
          paddingBottom: 'env(safe-area-inset-bottom)',
          transform: 'translateZ(0)',
          WebkitTransform: 'translateZ(0)',
          willChange: 'transform',
        }}
      >
        <ul className="mx-auto max-w-lg grid grid-cols-5">
          {TABS.map((t) => (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={isActive(t.href) ? 'page' : undefined}
                className={
                  'flex flex-col items-center justify-center gap-1 h-14 text-[11px] leading-none transition ' +
                  (isActive(t.href)
                    ? 'text-[#1e3a5f] dark:text-sky-300 font-semibold'
                    : 'text-slate-500 dark:text-slate-400')
                }
              >
                <t.icon aria-hidden className="size-5" strokeWidth={isActive(t.href) ? 2.25 : 1.75} />
                <span>{t.label}</span>
              </Link>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="そのほかのメニューを開く"
              data-instant="true"
              className={
                'w-full flex flex-col items-center justify-center gap-1 h-14 text-[11px] leading-none transition ' +
                (menuActive
                  ? 'text-[#1e3a5f] dark:text-sky-300 font-semibold'
                  : 'text-slate-500 dark:text-slate-400')
              }
            >
              <MenuIcon aria-hidden className="size-5" strokeWidth={menuActive ? 2.25 : 1.75} />
              <span>メニュー</span>
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="メニュー">
        <div className="space-y-4">
          {MENU_GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="text-[11px] font-semibold text-slate-400 tracking-wide mb-1.5">{g.title}</h3>
              <ul className="space-y-1">
                {g.items.map((it) => (
                  <li key={it.href}>
                    {(() => {
                      const cls = 'flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 transition'
                      const inner = (
                        <>
                          <span
                            aria-hidden
                            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-[#1e3a5f] dark:bg-slate-800 dark:text-sky-300"
                          >
                            <it.icon className="size-5" strokeWidth={1.75} />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium">{it.label}</span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400">{it.note}</span>
                          </span>
                        </>
                      )
                      return it.external ? (
                        <a href={it.href} target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)} className={cls}>
                          {inner}
                        </a>
                      ) : (
                        <Link href={it.href} onClick={() => setMenuOpen(false)} className={cls}>
                          {inner}
                        </Link>
                      )
                    })()}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Sheet>
    </>
  )
}
