'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { OrgLogo } from '@/components/ui/org-logo'
import { categoryLabel } from '@/lib/categories'
import { TYPE_LABEL } from '@/lib/org-labels'
import { CHILD_PLACE_KINDS, childPlaceLabel } from '@/lib/child-place'
import { SENIOR_PLACE_DESC, SENIOR_PLACE_LABEL, placeTagLabel, type PlaceTag } from '@/lib/senior-place'
import { CAFE_PLACE_DESC, CAFE_PLACE_LABEL } from '@/lib/cafe-place'
import { KOSODATE_DESC, KOSODATE_LABEL } from '@/lib/kosodate'
import { NEW_BADGE_MS } from '@/lib/events-calendar'
import { groupByEventName, isSameEventName, memberSourceLinks } from '@/lib/event-name-groups'

const JST = 'Asia/Tokyo'
const hmFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: JST, hour: '2-digit', minute: '2-digit', hour12: false })
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: JST, year: 'numeric', month: '2-digit', day: '2-digit' })
function ymdInJst(d: Date): string { return ymdFmt.format(d) }
function jstDayNoonMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 3, 0, 0)
}

export type EventRow = {
  id: string
  title: string
  description: string | null
  category: string
  start_at: string
  end_at: string
  location: string | null
  online_flag: boolean
  organizer_type: 'member' | 'org'
  organizer_id: string
  organizer_name_text: string | null
  flyer_image_url: string | null
  child_place?: 'ibasho' | 'oyako' | null
  senior_place?: boolean | null
  cafe_place?: boolean | null
  kosodate?: boolean | null
  /** 情報元（どこから入った情報か）。同じ名称の催しをまとめたときの内訳に使う */
  external_source?: string | null
  /** 登録日時。「New」の札（登録から72時間）の判定に使う */
  created_at?: string | null
}
export type OrgInfo = { id: string; name: string; type: string; legal_form: string | null; logo_url: string | null }

// 期間イベント（会期が複数日にまたがる）の判定。終了時刻ちょうど0:00の催しを
// 翌日扱いしてしまわないよう、終了時刻から1分引いてから日付化してから開始日と比べる
function periodEndYmd(r: EventRow): string {
  return ymdInJst(new Date(new Date(r.end_at).getTime() - 60_000))
}
function isMultiDayEvent(r: EventRow): boolean {
  return ymdInJst(new Date(r.start_at)) !== periodEndYmd(r)
}

type Props = {
  events: EventRow[]
  orgInfo: Record<string, OrgInfo>  // organizer_id → org info
  cells: string[]                    // 月グリッドの 42 セル（YYYY-MM-DD）
  year: number
  month: number
  today: string
  isLoggedIn: boolean
  view: 'calendar' | 'list'
  currentUserId?: string | null
  isAdmin?: boolean
  // 子どもの居場所での絞り込み（URL の ?tag=。null＝絞り込みなし）。events は絞り込み済みで届く
  tag?: PlaceTag | null
  // 月送り・ビュー切替のリンクの土台（既定は /events。専用ページでは /events/kodomo）
  basePath?: string
  // この時刻（ミリ秒）以降に登録された催しに「New」の札を出す。サーバー側で決めて渡す（表示のずれ防止）。未指定なら出さない
  newSinceMs?: number | null
  // 表示中の月に関係なく取った「72時間以内に登録された、終わっていない催し」。カレンダー上の新着帯に使う
  newEvents?: EventRow[]
}

// 「New」の札を付ける催しの id を求める。
// 登録から一定時間内（newSinceMs 以降に登録）の催しが対象。ただし毎週の教室のように
// 題名と主催が同じ回がまとめて登録されたときは、札が並ぶとうるさいので1件だけにする
// （まだ終わっていない回のうちいちばん早い回。全回終わっていれば最初の回）。
// 「今」は newSinceMs から逆算し、サーバーと画面で判定がずれないようにする。
function newBadgeIds(events: EventRow[], newSinceMs: number | null | undefined, newBadgeMs: number): Set<string> {
  const ids = new Set<string>()
  if (newSinceMs == null) return ids
  const nowMs = newSinceMs + newBadgeMs
  const best = new Map<string, EventRow>()
  const rank = (r: EventRow) => {
    const start = Date.parse(r.start_at)
    const ended = Date.parse(r.end_at) < nowMs
    return { ended, start }
  }
  for (const r of events) {
    if (!r.created_at) continue
    const t = Date.parse(r.created_at)
    if (!Number.isFinite(t) || t < newSinceMs) continue
    const organizer = r.organizer_type === 'org' ? `org:${r.organizer_id}` : `member:${r.organizer_id}:${(r.organizer_name_text ?? '').trim()}`
    const key = `${r.title.trim()}\u0000${organizer}`
    const cur = best.get(key)
    if (!cur) { best.set(key, r); continue }
    const a = rank(r), b = rank(cur)
    if ((a.ended === b.ended && a.start < b.start) || (!a.ended && b.ended)) best.set(key, r)
  }
  for (const r of best.values()) ids.add(r.id)
  return ids
}

const NO_EVENTS: EventRow[] = []

function NewBadge() {
  return (
    <span className="inline-block align-[2px] mr-1 px-1.5 py-px rounded text-[10px] font-bold leading-tight tracking-wide bg-rose-600 text-white dark:bg-rose-500" aria-label="新着">New</span>
  )
}

const TYPE_ORDER: Array<'civic_group' | 'business' | 'government'> = ['civic_group', 'business', 'government']

export default function EventsBrowser({ events, orgInfo, cells, year, month, today, isLoggedIn, view, currentUserId = null, isAdmin = false, tag = null, basePath = '/events', newSinceMs = null, newEvents = NO_EVENTS }: Props) {
  const [query, setQuery] = useState('')
  const [orgFilter, setOrgFilter] = useState<string>('all')  // 'all' | 'member_only' | orgId
  const [typeFilter, setTypeFilter] = useState<string | null>(null)  // null | 'civic_group' | 'business' | 'government'
  const [onlineOnly, setOnlineOnly] = useState(false)
  // 絞り込みの開閉。居場所で絞り込んでいるとき（?tag=）は最初から開いておく
  const [filtersOpen, setFiltersOpen] = useState(!!tag)
  // 「New」の札を付ける催し（絞り込み前の全件で決める＝絞り込みで札の位置が動かない）
  // 札の判定は「表示中の月の催し＋月の外の新着」をまとめて行い、帯と各行で同じ1件に付ける
  const newIds = useMemo(() => {
    const seen = new Set(events.map((e) => e.id))
    const all = events.concat(newEvents.filter((e) => !seen.has(e.id)))
    return newBadgeIds(all, newSinceMs, NEW_BADGE_MS)
  }, [events, newEvents, newSinceMs])
  const bannerEvents = useMemo(
    () => newEvents.filter((e) => newIds.has(e.id)).sort((a, b) => a.start_at.localeCompare(b.start_at)),
    [newEvents, newIds],
  )

  // 一覧に「編集」リンクを出すか。ここで拾えるのは管理者と登録者本人の分だけで、
  // 団体役員など他の編集権限者にはリンクが出ない（その場合は従来どおり詳細ページの「編集」から入る）。
  // 誤って出すと押した先で弾かれてしまうため、確実に編集できる条件だけに絞っている。
  function canEditRow(r: EventRow): boolean {
    return isAdmin || (!!currentUserId && r.organizer_id === currentUserId)
  }

  // 主催団体ラベル
  function organizerLabel(r: EventRow): string {
    if (r.organizer_type === 'org') return orgInfo[r.organizer_id]?.name ?? '団体'
    if (r.organizer_name_text) return `${r.organizer_name_text}（代理登録）`
    return '個人主催'
  }

  // 主催団体種別（type フィルタ用）
  function organizerType(r: EventRow): 'member' | 'civic_group' | 'business' | 'government' | 'unknown' {
    if (r.organizer_type === 'member') return 'member'
    const info = orgInfo[r.organizer_id]
    return (info?.type as 'civic_group' | 'business' | 'government') ?? 'unknown'
  }

  // 主催別の件数（フィルタチップ用）
  const orgCounts = useMemo(() => {
    const c: Record<string, number> = { all: events.length, member_only: 0 }
    for (const e of events) {
      if (e.organizer_type === 'member') c.member_only++
      else c[e.organizer_id] = (c[e.organizer_id] ?? 0) + 1
    }
    return c
  }, [events])

  // 種別別の件数
  const typeCounts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of events) {
      const t = organizerType(e)
      if (t === 'unknown' || t === 'member') continue
      c[t] = (c[t] ?? 0) + 1
    }
    return c
  }, [events, orgInfo])

  // 主催団体のドロップダウン候補（このイベントセットに登場するもののみ、件数降順）
  const orgOptions = useMemo(() => {
    const seen = new Set<string>()
    const opts: Array<{ id: string; name: string; type: string; count: number }> = []
    for (const e of events) {
      if (e.organizer_type !== 'org') continue
      if (seen.has(e.organizer_id)) continue
      seen.add(e.organizer_id)
      const info = orgInfo[e.organizer_id]
      if (!info) continue
      opts.push({ id: info.id, name: info.name, type: info.type, count: orgCounts[info.id] ?? 0 })
    }
    return opts.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ja'))
  }, [events, orgInfo, orgCounts])

  // フィルタ適用
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return events.filter((e) => {
      // 種別
      if (typeFilter) {
        if (organizerType(e) !== typeFilter) return false
      }
      // 団体
      if (orgFilter !== 'all') {
        if (orgFilter === 'member_only') {
          if (e.organizer_type !== 'member') return false
        } else {
          if (e.organizer_id !== orgFilter) return false
        }
      }
      // オンライン
      if (onlineOnly && !e.online_flag) return false
      // 検索
      if (q) {
        const orgName = e.organizer_type === 'org' ? (orgInfo[e.organizer_id]?.name ?? '') : (e.organizer_name_text ?? '')
        const hay = `${e.title} ${e.description ?? ''} ${e.location ?? ''} ${orgName}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [events, query, orgFilter, typeFilter, onlineOnly, orgInfo])

  const hasActiveFilter = !!query || orgFilter !== 'all' || typeFilter !== null || onlineOnly

  // 「しぼり込む」ボタンの横に出す、いま選んでいる条件（検索の語は入力欄に見えているので入れない）
  const filterSummary: string[] = []
  if (tag) filterSummary.push(placeTagLabel(tag))
  if (typeFilter) filterSummary.push(TYPE_LABEL[typeFilter] ?? typeFilter)
  if (onlineOnly) filterSummary.push('オンラインのみ')
  if (orgFilter === 'member_only') filterSummary.push('個人主催のみ')
  else if (orgFilter !== 'all') filterSummary.push(orgInfo[orgFilter]?.name ?? '主催を指定')
  // 専用ページ（/events/kodomo）は畳まない
  const showFilters = basePath !== '/events' || filtersOpen

  // 月送り URL（view + 既存フィルタは URL に乗せず client state のみ）
  const router = useRouter()
  const [navPending, startNav] = useTransition()
  const prevYm = (() => { const total = year * 12 + (month - 1) - 1; return `${Math.floor(total / 12)}-${String((total % 12 + 12) % 12 + 1).padStart(2, '0')}` })()
  const nextYm = (() => { const total = year * 12 + (month - 1) + 1; return `${Math.floor(total / 12)}-${String((total % 12 + 12) % 12 + 1).padStart(2, '0')}` })()
  const thisYm = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
  // 月送り・ビュー切替でも ?tag= を引き継ぐ（共有したURLのまま月をめくれるように）
  const tagSuffix = tag ? `&tag=${tag}` : ''
  const viewSuffix = (view === 'list' ? '&view=list' : '') + tagSuffix
  const calendarSuffix = tagSuffix

  const selectedYm = `${year}-${String(month).padStart(2, '0')}`

  function tagHref(t: PlaceTag): string {
    return `${basePath}?ym=${selectedYm}${view === 'list' ? '&view=list' : ''}&tag=${t}`
  }

  function jumpToYm(ym: string) {
    if (ym === selectedYm) return
    startNav(() => router.push(`${basePath}?ym=${ym}${viewSuffix}`))
  }

  // 日付ごと集約（フィルタ後のもの）
  const byDate = useMemo(() => {
    const m = new Map<string, EventRow[]>()
    for (const r of filtered) {
      if (isMultiDayEvent(r)) continue  // 期間イベントは日付のマスに入れず、カレンダー上部の帯に出す
      const endMs = jstDayNoonMs(ymdInJst(new Date(r.end_at)))
      let ms = jstDayNoonMs(ymdInJst(new Date(r.start_at)))
      let guard = 0
      while (ms <= endMs && guard < 62) {
        const key = ymdInJst(new Date(ms))
        const list = m.get(key) ?? []
        list.push(r)
        m.set(key, list)
        ms += 86_400_000
        guard++
      }
    }
    return m
  }, [filtered])

  // 期間イベント（会期が複数日にまたがるもの）のうち、表示中の年月に会期が1日でもかかるもの。開始日の昇順
  const periodEvents = useMemo(() => {
    const mm = String(month).padStart(2, '0')
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const monthStart = `${year}-${mm}-01`
    const monthEnd = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`
    return filtered
      .filter(isMultiDayEvent)
      .filter((r) => ymdInJst(new Date(r.start_at)) <= monthEnd && periodEndYmd(r) >= monthStart)
      .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
  }, [filtered, year, month])

  // 期間イベント（会期が複数日にまたがるもの）全件。月で絞らない。
  // 日付タップ時のパネル（CalendarView 内）が、表示月の前後にはみ出た前月末・翌月初のマスでも
  // 正しく期間イベントを拾えるようにするため
  const allPeriodEvents = useMemo(() => filtered.filter(isMultiDayEvent), [filtered])

  return (
    <div className="space-y-5">
      {/* 月送り + ビュー切替 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Link href={`${basePath}?ym=${prevYm}${viewSuffix}`}>
            <Button variant="outline" size="sm" aria-label="前の月">‹</Button>
          </Link>
          <span className="mx-1 flex items-center gap-1">
            <YearPicker year={year} month={month} today={today} disabled={navPending} onPick={jumpToYm} />
            <MonthPicker year={year} month={month} today={today} disabled={navPending} onPick={jumpToYm} />
          </span>
          <Link href={`${basePath}?ym=${nextYm}${viewSuffix}`}>
            <Button variant="outline" size="sm" aria-label="次の月">›</Button>
          </Link>
          <Link href={`${basePath}?ym=${thisYm}${viewSuffix}`}>
            <Button variant="ghost" size="sm">今月</Button>
          </Link>
          {navPending && (
            <span role="status" className="ml-1 flex items-center gap-1.5 text-xs text-slate-500">
              <span className="cidao-ym-spinner" aria-hidden />
              読み込み中…
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 text-xs">
          <Link href={`${basePath}?ym=${year}-${String(month).padStart(2, '0')}${calendarSuffix}`}>
            <Button variant={view === 'calendar' ? 'default' : 'outline'} size="sm">カレンダー</Button>
          </Link>
          <Link href={`${basePath}?ym=${year}-${String(month).padStart(2, '0')}&view=list${tagSuffix}`}>
            <Button variant={view === 'list' ? 'default' : 'outline'} size="sm">リスト</Button>
          </Link>
        </div>
      </div>

      {/* 検索 + フィルタ */}
      <div className="space-y-2">
        {/* /events は、検索としぼり込みを1行に並べる（2026-11-27・カレンダーを最初の画面に入れるため）。専用ページは今までどおり */}
        <div className={basePath === '/events' ? 'flex items-center gap-2' : undefined}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={basePath === '/events' ? 'イベント名・場所・主催で検索' : 'イベント名・場所・主催団体・説明で検索'}
          aria-label="イベント名・場所・主催団体・説明で検索"
          className={`${basePath === '/events' ? 'min-w-0 flex-1' : 'w-full'} rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400`}
        />

        {/* イベントカレンダー本体では、絞り込みを1つのボタンに畳む（開いた直後は 月の切り替え・表示切替・検索 だけ）。
            条件を選んでいるときは、ボタンの横に選んでいる内容を出す。専用ページ（/events/kodomo）は畳まない。 */}
        {basePath === '/events' && (
            <button
              type="button"
              onClick={() => setFiltersOpen(!filtersOpen)}
              aria-expanded={filtersOpen}
              aria-controls="events-filters"
              data-instant="true"
              className={`shrink-0 whitespace-nowrap text-sm px-3 py-2 rounded-full border transition ${
                filterSummary.length > 0
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              しぼり込む{filterSummary.length > 0 ? `（${filterSummary.length}）` : ''} {filtersOpen ? '▴' : '▾'}
            </button>
        )}
        </div>
        {basePath === '/events' && filterSummary.length > 0 && (
          <p className="text-xs text-slate-600 dark:text-slate-400">{filterSummary.join('・')}</p>
        )}

        {showFilters && (
        <div id="events-filters" className="space-y-2">
        {/* 居場所での絞り込み（URL の ?tag=。押すとページを読み直す＝そのまま共有・埋め込みできる） */}
        {basePath === '/events' ? (
          // イベントカレンダー本体：1行にまとめる（すべて／子ども／高齢者／コミュニティカフェ）。
          // 子どもの細かい分け方（居場所型・親子が集まる場）は、子どもを選んでいるときだけ後ろに出す。
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-0.5">対象・居場所でさがす:</span>
            <TagChip href={`/events?ym=${selectedYm}${view === 'list' ? '&view=list' : ''}`} active={!tag}>
              すべて
            </TagChip>
            <TagChip href={tagHref('kodomo')} active={tag === 'kodomo'} title="子ども食堂・おやこカフェ・おはなし会・親子講座など">
              🧒 子ども
            </TagChip>
            <TagChip href={tagHref('kosodate')} active={tag === 'kosodate'} title={KOSODATE_DESC}>
              🍼 {KOSODATE_LABEL}
            </TagChip>
            <TagChip href={tagHref('senior')} active={tag === 'senior'} title={SENIOR_PLACE_DESC}>
              🧓 高齢者
            </TagChip>
            <TagChip href={tagHref('cafe')} active={tag === 'cafe'} title={CAFE_PLACE_DESC}>
              ☕ {CAFE_PLACE_LABEL}
            </TagChip>
            {(tag === 'kodomo' || tag === 'ibasho' || tag === 'oyako') &&
              CHILD_PLACE_KINDS.map((k) => (
                <TagChip key={k.key} href={tagHref(k.key)} active={tag === k.key} title={k.desc}>
                  {k.label}
                </TagChip>
              ))}
          </div>
        ) : (
          // 専用ページ（/events/kodomo）：子どもの居場所だけ
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-0.5">🧒 子どもの居場所:</span>
            <TagChip href={`/events?ym=${selectedYm}${view === 'list' ? '&view=list' : ''}`} active={!tag}>
              すべてのイベント
            </TagChip>
            <TagChip href={tagHref('kodomo')} active={tag === 'kodomo'}>
              子どもの居場所（すべて）
            </TagChip>
            {CHILD_PLACE_KINDS.map((k) => (
              <TagChip key={k.key} href={tagHref(k.key)} active={tag === k.key} title={k.desc}>
                {k.label}
              </TagChip>
            ))}
          </div>
        )}
        {tag && (
          <p className="text-xs text-slate-500">
            「{placeTagLabel(tag)}」の催しだけを表示しています。目印は、題名・主催名からの自動判定と、主催者・運営の確認で付けています。付いていない催しは載りません。
          </p>
        )}

        {/* 種別フィルタ */}
        <div className="flex flex-wrap gap-1.5">
          <FilterChip active={typeFilter === null} onClick={() => setTypeFilter(null)}>
            すべての種別
          </FilterChip>
          {TYPE_ORDER.map((t) => {
            const count = typeCounts[t] ?? 0
            if (!count) return null
            return (
              <FilterChip key={t} active={typeFilter === t} onClick={() => setTypeFilter(typeFilter === t ? null : t)}>
                {TYPE_LABEL[t]} <span className="text-slate-400">{count}</span>
              </FilterChip>
            )
          })}
          <FilterChip active={onlineOnly} onClick={() => setOnlineOnly(!onlineOnly)}>
            🌐 オンラインのみ
          </FilterChip>
        </div>

        {/* 主催団体絞り込み（select） */}
        <div className="flex items-center gap-2 text-sm">
          <label className="text-slate-500 text-xs whitespace-nowrap">主催:</label>
          <select
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
            className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm max-w-md"
          >
            <option value="all">すべての主催（{orgCounts.all}件）</option>
            {orgCounts.member_only > 0 && (
              <option value="member_only">個人主催のみ（{orgCounts.member_only}件）</option>
            )}
            <optgroup label="団体">
              {orgOptions.map((o) => (
                <option key={o.id} value={o.id}>{o.name}（{o.count}件）</option>
              ))}
            </optgroup>
          </select>
        </div>
        </div>
        )}
      </div>

      {/* 結果数 + クリア */}
      <div className={`text-xs text-slate-500 flex items-center justify-between${basePath === '/events' && !hasActiveFilter ? ' hidden' : ''}`}>
        <span>{filtered.length} / {events.length} 件</span>
        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => { setQuery(''); setOrgFilter('all'); setTypeFilter(null); setOnlineOnly(false) }}
            data-instant="true"
            className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 underline"
          >
            フィルタを解除
          </button>
        )}
      </div>

      {/* ビュー本体（月の読み込み中は淡くして待ちを示す） */}
      <div className={navPending ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
      {view === 'calendar' ? (
        <>
          <NewEventsStrip events={bannerEvents} />
          <PeriodEventsStrip events={periodEvents} month={month} />
          <CalendarView cells={cells} byDate={byDate} periodEvents={allPeriodEvents} today={today} year={year} month={month} isLoggedIn={isLoggedIn} orgInfo={orgInfo} organizerLabel={organizerLabel} newIds={newIds} />
        </>
      ) : (
        <ListView events={filtered} today={today} organizerLabel={organizerLabel} orgInfo={orgInfo} canEditRow={canEditRow} newIds={newIds} />
      )}
      </div>
    </div>
  )
}

// 年月ジャンプの土台。ボタンを押すと下に小さなパネルを開く。
// 開閉・外側クリック・Escape はここで面倒を見て、中身（年 or 月）は呼び出し側が渡す
function PickerPopover({
  label, ariaLabel, disabled, width, children,
}: {
  label: string
  ariaLabel: string
  disabled: boolean
  width: string
  children: (close: () => void) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: MouseEvent | TouchEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        data-instant="true"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-lg font-medium tabular-nums hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-60"
      >
        {label}
        <span className={`text-xs text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden>&#9662;</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={ariaLabel}
          className={`absolute left-0 top-full z-30 mt-1 ${width} rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 shadow-lg`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

// パネル内の選択肢ボタン（年・月で共通）。選択中は反転、今年・今月はリングで示す
function PickerCell({
  selected, isNow, onClick, children,
}: {
  selected: boolean
  isNow: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected ? 'true' : undefined}
      data-instant="true"
      className={`rounded-md py-2 text-sm tabular-nums transition ${
        selected
          ? 'bg-accent-strong text-accent-strong-fg'
          : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
      } ${isNow && !selected ? 'ring-1 ring-inset ring-amber-400 dark:ring-amber-600' : ''}`}
    >
      {children}
    </button>
  )
}

function NowLegend({ text }: { text: string }) {
  return (
    <p className="mt-2 text-[10px] text-slate-500">
      <span className="inline-block h-2 w-2 rounded-sm ring-1 ring-amber-400 align-middle" aria-hidden /> {text}
    </p>
  )
}

// 年だけを選ぶパネル（月は今の表示のまま持ち越す）
function YearPicker({
  year, month, today, disabled, onPick,
}: {
  year: number
  month: number
  today: string
  disabled: boolean
  onPick: (ym: string) => void
}) {
  const todayYear = Number(today.split('-')[0])
  // 行き先のない年は出さない。矢印で範囲外へ移動していた場合はその年も残す
  const years = useMemo(() => {
    const set = new Set<number>()
    for (let y = todayYear - 1; y <= todayYear + 2; y++) set.add(y)
    set.add(year)
    return Array.from(set).sort((a, b) => a - b)
  }, [todayYear, year])
  const mm = String(month).padStart(2, '0')

  return (
    <PickerPopover
      label={`${year}年`}
      ariaLabel={`表示中の年: ${year}年。年を選ぶ`}
      disabled={disabled}
      width="w-[176px]"
    >
      {(close) => (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {years.map((y) => (
              <PickerCell
                key={y}
                selected={y === year}
                isNow={y === todayYear}
                onClick={() => { close(); onPick(`${y}-${mm}`) }}
              >
                {y}年
              </PickerCell>
            ))}
          </div>
          <NowLegend text="が今年です" />
        </>
      )}
    </PickerPopover>
  )
}

// 月だけを選ぶパネル（年は今の表示のまま持ち越す）
function MonthPicker({
  year, month, today, disabled, onPick,
}: {
  year: number
  month: number
  today: string
  disabled: boolean
  onPick: (ym: string) => void
}) {
  const [todayYear, todayMonth] = today.split('-').map(Number)

  return (
    <PickerPopover
      label={`${month}月`}
      ariaLabel={`表示中の月: ${month}月。月を選ぶ`}
      disabled={disabled}
      width="w-[236px]"
    >
      {(close) => (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => (
              <PickerCell
                key={mm}
                selected={mm === month}
                isNow={year === todayYear && mm === todayMonth}
                onClick={() => { close(); onPick(`${year}-${String(mm).padStart(2, '0')}`) }}
              >
                {mm}月
              </PickerCell>
            ))}
          </div>
          <NowLegend text="が今月です" />
        </>
      )}
    </PickerPopover>
  )
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-instant="true"
      className={`px-2.5 py-1 rounded-full text-xs border transition ${
        active
          ? 'bg-accent-strong text-accent-strong-fg border-accent-strong'
          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-slate-400'
      }`}
    >
      {children}
    </button>
  )
}

// 子どもの居場所の絞り込みチップ（リンク。サーバー側で絞って読み直す）
function TagChip({ href, active, title, children }: { href: string; active: boolean; title?: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      title={title}
      aria-current={active ? 'true' : undefined}
      className={`px-2.5 py-1 rounded-full text-xs border transition ${
        active
          ? 'bg-accent-strong text-accent-strong-fg border-accent-strong'
          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-slate-400'
      }`}
    >
      {children}
    </Link>
  )
}

// 新着帯の日時「11/28（土）10:00」（日本時間）
const newStripFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
function formatNewStripDate(e: EventRow): string {
  if (isMultiDayEvent(e)) return formatPeriodRange(ymdInJst(new Date(e.start_at)), periodEndYmd(e))
  const p = Object.fromEntries(newStripFmt.formatToParts(new Date(e.start_at)).map((x) => [x.type, x.value]))
  return `${p.month}/${p.day}（${p.weekday}）${p.hour}:${p.minute}`
}

// カレンダー上部の「新着」帯。マス目には札を付けないので、登録から72時間以内の催しをここで知らせる（押すと開く）
function NewEventsStrip({ events }: { events: EventRow[] }) {
  if (events.length === 0) return null
  return (
    <details className="mb-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 group">
      <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 px-3 py-2.5 text-sm font-semibold text-rose-800 dark:text-rose-200">
        <NewBadge />
        <span className="flex-1">新しく載ったイベント {events.length}件<span className="ml-1 text-xs font-normal text-rose-700/80 dark:text-rose-300/80">（登録から3日以内）</span></span>
        <span aria-hidden className="text-xs transition-transform group-open:rotate-180">▼</span>
      </summary>
      <ul className="space-y-1.5 px-3 pb-3">
        {events.map((e) => (
          <li key={e.id}>
            <Link href={`/events/${e.id}`} className="flex items-baseline gap-2 rounded-md border border-rose-100 dark:border-rose-900/60 bg-white dark:bg-slate-900 px-2.5 py-1.5 hover:bg-rose-50 dark:hover:bg-slate-800/50 transition-colors">
              <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">{formatNewStripDate(e)}</span>
              <span className="min-w-0 flex-1 text-sm text-slate-900 dark:text-slate-100 truncate">{e.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  )
}

// 会期「M/D〜M/D」。年をまたぐ場合のみ年も付ける（例: 2026/10/1〜2027/1/31）
function formatPeriodRange(startYmd: string, endYmd: string): string {
  const [sy, sm, sd] = startYmd.split('-').map(Number)
  const [ey, em, ed] = endYmd.split('-').map(Number)
  if (sy === ey) return `${sm}/${sd}〜${em}/${ed}`
  return `${sy}/${sm}/${sd}〜${ey}/${em}/${ed}`
}

// カレンダー上部の「開催中の期間イベント」欄。複数日にまたがる催しは日付マスに入れず、ここにまとめて出す
function PeriodEventsStrip({ events, month }: { events: EventRow[]; month: number }) {
  if (events.length === 0) return null

  const VISIBLE = 5
  const head = events.slice(0, VISIBLE)
  const rest = events.slice(VISIBLE)

  const renderItem = (e: EventRow) => {
    const startYmd = ymdInJst(new Date(e.start_at))
    const endYmd = periodEndYmd(e)
    return (
      <li key={e.id}>
        <Link href={`/events/${e.id}`} className="flex items-center gap-2 rounded-md border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          {e.flyer_image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={e.flyer_image_url} alt="" className="w-8 h-9 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-slate-900 dark:text-slate-100 truncate">{e.title}</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
              {formatPeriodRange(startYmd, endYmd)}
              {e.location && <> ・📍 {e.location}</>}
            </span>
          </span>
        </Link>
      </li>
    )
  }

  return (
    // 2026-11-27 事業主の指示：はじめは閉じておき、カレンダーへすぐ届くようにする（押すと開く。「新着」の帯と同じ作り）
    <details className="mb-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg group/period">
      <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 px-3 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-200">
        <span className="flex-1">開催中の期間イベント（{month}月） <span className="text-xs font-normal text-slate-500">{events.length}件</span></span>
        <span aria-hidden className="text-xs text-slate-500 transition-transform group-open/period:rotate-180">▼</span>
      </summary>
      <div className="px-3 pb-3 space-y-2">
        <ul className="space-y-1.5">{head.map(renderItem)}</ul>
        {rest.length > 0 && (
          <details>
            <summary className="cursor-pointer select-none text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 underline">
              ほか {rest.length} 件を表示
            </summary>
            <ul className="space-y-1.5 mt-1.5">{rest.map(renderItem)}</ul>
          </details>
        )}
      </div>
    </details>
  )
}

/**
 * 「○月○日 のイベント」の行の左端に出す、チラシの縮小版（2026-11-25）。
 * 上の「開催中の期間イベント」の欄には縮小版が出るのに、日付を押して出る欄は 📎 の印だけだった（事業主の指摘）。
 * 大きさも置き場所（左端）も、期間イベントの欄と同じにする（はじめ右端に置いたが、同日の事業主の指摘「期間イベントは左にチラシがある」で左へ）。
 * チラシの無い行は同じ幅を空けて、時刻の位置をそろえる
 */
function FlyerThumb({ url }: { url: string | null }) {
  if (!url) return <span aria-hidden className="w-8 shrink-0" />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" loading="lazy" decoding="async" className="w-8 h-9 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0" />
  )
}

/** 同じ名称でまとめた催しのチラシ。代表の催しに無ければ、同じ名称のほかの情報元のものを使う */
function groupFlyerUrl(main: EventRow, members: EventRow[]): string | null {
  return main.flyer_image_url ?? members.find((m) => m.flyer_image_url)?.flyer_image_url ?? null
}

function CalendarView({
  cells, byDate, periodEvents, today, year, month, isLoggedIn, orgInfo, organizerLabel, newIds,
}: {
  cells: string[]
  byDate: Map<string, EventRow[]>
  periodEvents: EventRow[]
  today: string
  year: number
  month: number
  isLoggedIn: boolean
  orgInfo: Record<string, OrgInfo>
  organizerLabel: (r: EventRow) => string
  newIds: Set<string>
}) {
  // 日付タップで、その日のイベント一覧をカレンダー直下に表示する。
  // 初期表示は「今日」（イベントがある場合のみパネルが出る）
  const [selected, setSelected] = useState<string>(today)
  const panelRef = useRef<HTMLDivElement>(null)

  // カレンダーが縦に大きくパネルが画面外に出るため、タップ結果に気づけるよう
  // 再レンダー後（rAF = paint 前）にパネルを視界内へスクロールさせる
  function selectDate(ymd: string) {
    setSelected(ymd)
    requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'nearest',
      })
    })
  }
  const selectedItems = useMemo(() => byDate.get(selected) ?? [], [byDate, selected])
  // 選択日の会期中にかかる期間イベント（開始日の昇順）
  const selectedPeriodItems = useMemo(
    () => periodEvents
      .filter((e) => ymdInJst(new Date(e.start_at)) <= selected && periodEndYmd(e) >= selected)
      .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime()),
    [periodEvents, selected],
  )
  // 同じ名称の催しは1つにまとめる。期間の催しが、その日の催しと同じ名称なら、その内訳に入れる
  const { dayGroups, periodGroups } = useMemo(() => {
    const dg = groupByEventName(selectedItems)
    const rest: EventRow[] = []
    for (const p of selectedPeriodItems) {
      const hit = dg.find((g) => g.members.some((m) => isSameEventName(m.title, p.title)))
      if (hit) hit.members.push(p)
      else rest.push(p)
    }
    return { dayGroups: dg, periodGroups: groupByEventName(rest) }
  }, [selectedItems, selectedPeriodItems])
  const selectedLabel = (() => {
    const [sy, sm, sd] = selected.split('-').map(Number)
    const dow = ['日', '月', '火', '水', '木', '金', '土'][new Date(sy, sm - 1, sd).getDay()]
    return `${sm}月${sd}日（${dow}）`
  })()

  return (
    <div className="space-y-3">
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
      <div className="grid grid-cols-7 text-[11px] font-medium border-b border-slate-200 dark:border-slate-800">
        {['日', '月', '火', '水', '木', '金', '土'].map((w, i) => (
          <div key={w} className={`px-2 py-1.5 text-center ${i === 0 ? 'text-rose-600 dark:text-rose-400' : i === 6 ? 'text-sky-600 dark:text-sky-400' : 'text-slate-600 dark:text-slate-400'}`}>
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 grid-rows-6">
        {cells.map((ymd, idx) => {
          const [cy, cm, cd] = ymd.split('-').map(Number)
          const inMonth = cy === year && cm === month
          const dow = idx % 7
          const isToday = ymd === today
          const isSelected = ymd === selected
          const items = byDate.get(ymd) ?? []
          // 同じ名称の催し（情報元ちがい）は、マスの中では1つにまとめる
          const cellGroups = groupByEventName(items)
          return (
            <div
              key={ymd}
              onClick={() => selectDate(ymd)}
              className={`min-h-[60px] md:min-h-[110px] border-r border-b border-slate-100 dark:border-slate-800 last:border-r-0 p-1 flex flex-col gap-1 ${items.length > 0 ? 'cursor-pointer' : ''} ${isSelected ? 'bg-amber-50/80 dark:bg-amber-950/30 ring-1 ring-inset ring-amber-300 dark:ring-amber-800' : inMonth ? '' : 'bg-slate-50/60 dark:bg-slate-950/40'}`}
            >
              <div className="flex items-center justify-between">
                <span className={`text-xs tabular-nums ${isToday ? 'inline-flex items-center justify-center w-5 h-5 rounded-full bg-accent-strong text-accent-strong-fg' : !inMonth ? 'text-slate-300 dark:text-slate-700' : dow === 0 ? 'text-rose-600 dark:text-rose-400' : dow === 6 ? 'text-sky-600 dark:text-sky-400' : 'text-slate-700 dark:text-slate-300'}`}>{cd}</span>
                {isLoggedIn && inMonth && (
                  <Link href={`/events/new?date=${ymd}`} aria-label={`${ymd} にイベント登録`} onClick={(ev) => ev.stopPropagation()} className="opacity-0 hover:opacity-100 focus:opacity-100 [@media(hover:none)]:pointer-events-none text-[10px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-1">＋</Link>
                )}
              </div>
              {/* スマホ幅では題名が読めないので、件数だけを大きく出す（2026-11-27 事業主の指示）。押すと下に一覧が出るのは同じ */}
              {cellGroups.length > 0 && (
                <div className="md:hidden flex-1 flex items-center justify-center" aria-label={`${cellGroups.length}件`}>
                  <span className={`inline-flex items-baseline justify-center min-w-[2rem] px-1.5 py-1 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-100 ${inMonth ? '' : 'opacity-50'}`}>
                    <span className="text-base font-bold tabular-nums leading-none">{cellGroups.length}</span>
                    <span className="text-[9px] leading-none ml-px">件</span>
                  </span>
                </div>
              )}
              <ul className="hidden md:flex flex-col gap-0.5 overflow-hidden">
                {cellGroups.slice(0, 3).map(({ main: e }) => (
                  <li key={e.id}>
                    <span title={`${hmFmt.format(new Date(e.start_at))} ${e.title} / ${organizerLabel(e)}`} className="block truncate text-[11px] px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-100">
                      {e.flyer_image_url && <span className="mr-0.5" aria-hidden>📎</span>}
                      {e.title}
                    </span>
                  </li>
                ))}
                {cellGroups.length > 3 && (
                  <li className="text-[10px] text-slate-500 px-1">+{cellGroups.length - 3} 件</li>
                )}
              </ul>
            </div>
          )
        })}
      </div>
    </div>

    {(selectedItems.length > 0 || selectedPeriodItems.length > 0) && (
      <div key={selected} ref={panelRef} className="cidao-panel-flash scroll-my-4 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 rounded-lg p-3 space-y-2">
        {/* 見出しの件数は、マスの数字と同じ数え方（その日だけの催し）にする。期間中の催しは下に分けて数える
            （2026-11-28 「数字よりも登録件数が多かった」。足した数を見出しに出していて、マスの数字と合わなかった） */}
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{selectedLabel} のイベント（{dayGroups.length}件）</p>
        {dayGroups.length === 0 && (
          <p className="text-xs text-slate-500 dark:text-slate-400">この日だけのイベントはありません。</p>
        )}
        <ul className="space-y-1.5">
          {dayGroups.map(({ main: e, members }) => (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="flex items-start gap-2 rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition">
                <FlyerThumb url={groupFlyerUrl(e, members)} />
                <span className="tabular-nums text-xs text-slate-500 dark:text-slate-400 pt-0.5 shrink-0">{hmFmt.format(new Date(e.start_at))}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-slate-900 dark:text-slate-100 leading-snug">
                    {newIds.has(e.id) && <NewBadge />}
                    {e.title}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">{organizerLabel(e)}</span>
                </span>
              </Link>
              {members.length > 1 && (
                <div className="mt-1 flex flex-wrap items-center gap-1 pl-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>情報元（{members.length}）：</span>
                  {memberSourceLinks(members).map((s) => (
                    <Link key={s.id} href={`/events/${s.id}`} className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/30 underline-offset-2 hover:underline">{s.label}</Link>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
        {periodGroups.length > 0 && (
          <p className="pt-1 text-sm font-semibold text-slate-800 dark:text-slate-200">
            この日も開催中の期間イベント（{periodGroups.length}件）
            <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">カレンダーのマスの数字には入りません</span>
          </p>
        )}
        <ul className="space-y-1.5">
          {periodGroups.map(({ main: e, members }) => (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="flex items-start gap-2 rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition">
                <FlyerThumb url={groupFlyerUrl(e, members)} />
                <span className="tabular-nums text-xs text-slate-500 dark:text-slate-400 pt-0.5 shrink-0">期間</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-slate-900 dark:text-slate-100 leading-snug">
                    {newIds.has(e.id) && <NewBadge />}
                    {e.title}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                    {formatPeriodRange(ymdInJst(new Date(e.start_at)), periodEndYmd(e))}・{organizerLabel(e)}
                  </span>
                </span>
              </Link>
              {members.length > 1 && (
                <div className="mt-1 flex flex-wrap items-center gap-1 pl-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>情報元（{members.length}）：</span>
                  {memberSourceLinks(members).map((s) => (
                    <Link key={s.id} href={`/events/${s.id}`} className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/30 underline-offset-2 hover:underline">{s.label}</Link>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    )}
    </div>
  )
}

function DateBadge({ iso }: { iso: string }) {
  const d = new Date(iso)
  const day = Number(new Intl.DateTimeFormat('en-US', { timeZone: JST, day: 'numeric' }).format(d))
  const wd = new Intl.DateTimeFormat('ja-JP', { timeZone: JST, weekday: 'short' }).format(d)
  const isSun = wd === '日'
  const isSat = wd === '土'
  return (
    <div
      className={`shrink-0 w-14 h-16 rounded-lg border flex flex-col items-center justify-center transition-colors ${
        isSun
          ? 'border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/40'
          : isSat
          ? 'border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40'
          : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800'
      }`}
    >
      <span className={`text-xl font-bold leading-none tabular-nums ${isSun ? 'text-rose-600 dark:text-rose-400' : isSat ? 'text-sky-600 dark:text-sky-400' : 'text-slate-800 dark:text-slate-100'}`}>
        {day}
      </span>
      <span className={`text-[10px] mt-0.5 ${isSun ? 'text-rose-500' : isSat ? 'text-sky-500' : 'text-slate-500'}`}>
        {wd}曜
      </span>
    </div>
  )
}

const SLIDE_DISTANCE_PX = 90

// スクロール位置と連動して左右からスライドイン/アウトさせる。
// 画面下端で0%、画面縦方向中央でちょうど100%になるよう進捗を計算し、
// スクロールを戻せば逆再生される（IntersectionObserverの一発トリガーではなく毎スクロールで再計算）。
function useScrollSlideReveal(
  itemsRef: React.MutableRefObject<Map<string, { el: HTMLLIElement; fromLeft: boolean }>>,
) {
  const rafIdRef = useRef(0)

  const apply = useCallback(() => {
    rafIdRef.current = 0
    const vh = window.innerHeight
    const start = vh          // 画面下端 = 進捗0
    const end = vh / 2        // 画面縦方向中央 = 進捗100%
    itemsRef.current.forEach(({ el, fromLeft }) => {
      const rect = el.getBoundingClientRect()
      if (rect.height === 0) return // <details> が閉じている等
      const itemCenter = rect.top + rect.height / 2
      let progress = (start - itemCenter) / (start - end)
      progress = Math.min(1, Math.max(0, progress))
      const tx = (fromLeft ? -SLIDE_DISTANCE_PX : SLIDE_DISTANCE_PX) * (1 - progress)
      el.style.opacity = String(progress)
      el.style.transform = `translateX(${tx}px)`
    })
  }, [itemsRef])

  // <details>の開閉やウィンドウリサイズ時にも手動で再計算できるようにする
  const requestApply = useCallback(() => {
    if (rafIdRef.current) return
    rafIdRef.current = requestAnimationFrame(apply)
  }, [apply])

  useEffect(() => {
    requestApply()
    window.addEventListener('scroll', requestApply, { passive: true })
    window.addEventListener('resize', requestApply)
    return () => {
      window.removeEventListener('scroll', requestApply)
      window.removeEventListener('resize', requestApply)
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current)
    }
  }, [requestApply])

  return requestApply
}

function RevealItem({
  id,
  fromLeft,
  itemsRef,
  children,
}: {
  id: string
  fromLeft: boolean
  itemsRef: React.MutableRefObject<Map<string, { el: HTMLLIElement; fromLeft: boolean }>>
  children: React.ReactNode
}) {
  return (
    <li
      ref={(el) => {
        if (el) itemsRef.current.set(id, { el, fromLeft })
        else itemsRef.current.delete(id)
      }}
      style={{ opacity: 0, transform: `translateX(${fromLeft ? -SLIDE_DISTANCE_PX : SLIDE_DISTANCE_PX}px)` }}
    >
      {children}
    </li>
  )
}

function ListView({ events, today, organizerLabel, orgInfo, canEditRow, newIds }: { events: EventRow[]; today: string; organizerLabel: (r: EventRow) => string; orgInfo: Record<string, OrgInfo>; canEditRow: (r: EventRow) => boolean; newIds: Set<string> }) {
  // 年月ごとにグルーピング（表示順は events の並び = start_at 昇順を維持）
  const { groups, membersOf } = useMemo(() => {
    const m = new Map<string, { label: string; items: EventRow[] }>()
    // 同じ日・同じ名称の催し（情報元ちがい）は1つにまとめ、代表の1件だけを並べる（内訳は membersOf で引く）
    const membersOf = new Map<string, EventRow[]>()
    const byDay = new Map<string, EventRow[]>()
    for (const e of events) {
      const k = ymdFmt.format(new Date(e.start_at))
      byDay.set(k, [...(byDay.get(k) ?? []), e])
    }
    const mains: EventRow[] = []
    for (const dayItems of byDay.values()) {
      for (const g of groupByEventName(dayItems)) {
        mains.push(g.main)
        membersOf.set(g.main.id, g.members)
      }
    }
    mains.sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
    for (const e of mains) {
      const d = new Date(e.start_at)
      const key = new Intl.DateTimeFormat('en-CA', { timeZone: JST, year: 'numeric', month: '2-digit' }).format(d)
      const label = `${new Intl.DateTimeFormat('ja-JP', { timeZone: JST, year: 'numeric', month: 'long' }).format(d)}`
      const g = m.get(key) ?? { label, items: [] }
      g.items.push(e)
      m.set(key, g)
    }
    return { groups: Array.from(m.entries()), membersOf }
  }, [events])

  const itemsRef = useRef(new Map<string, { el: HTMLLIElement; fromLeft: boolean }>())
  const requestReveal = useScrollSlideReveal(itemsRef)

  if (events.length === 0) {
    return <p className="text-slate-400 text-center py-12">該当するイベントがありません</p>
  }

  const thisMonthKey = today.slice(0, 7)

  // 1件分の行（今月の「終了した分」と「今日以降」で同じ見た目を使う）
  const renderItem = (e: EventRow) => {
              const info = e.organizer_type === 'org' ? orgInfo[e.organizer_id] : undefined
              const members = membersOf.get(e.id) ?? [e]
              return (
                <RevealItem key={e.id} id={e.id} fromLeft={false} itemsRef={itemsRef}>
                  {/* 1件ごとに枠で囲む（2026-11-27 事業主の指摘「どこまでが1つか分かりにくい」。掲示板・団体などの一覧と同じ枠） */}
                  <div className="relative overflow-hidden bg-white dark:bg-slate-900 border-2 border-slate-300 dark:border-slate-700 rounded-xl shadow-md hover:border-slate-500 hover:shadow-lg dark:hover:border-slate-500 transition">
                  <Link href={`/events/${e.id}`} className="flex gap-3 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                    <DateBadge iso={e.start_at} />
                    {e.flyer_image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={e.flyer_image_url} alt="" className="w-14 h-16 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0 transition-transform hover:scale-[1.03]" />
                    ) : info ? (
                      <div className="shrink-0"><OrgLogo src={info.logo_url} name={info.name} size="lg" /></div>
                    ) : null}
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between mb-1 gap-2">
                        <h2 className="text-base font-semibold truncate">{newIds.has(e.id) && <NewBadge />}{e.title}</h2>
                        <span className="text-xs text-slate-500 whitespace-nowrap tabular-nums">
                          {hmFmt.format(new Date(e.start_at))}
                        </span>
                      </div>
                      <div className="flex gap-2 text-xs flex-wrap items-center">
                        <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded">{categoryLabel(e.category)}</span>
                        {e.child_place && (
                          <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 rounded">🧒 {childPlaceLabel(e.child_place)}</span>
                        )}
                        {e.kosodate && (
                          <span className="px-2 py-0.5 bg-pink-100 dark:bg-pink-900/40 text-pink-900 dark:text-pink-200 rounded">🍼 {KOSODATE_LABEL}</span>
                        )}
                        {e.senior_place && (
                          <span className="px-2 py-0.5 bg-teal-100 dark:bg-teal-900/40 text-teal-900 dark:text-teal-200 rounded">🧓 {SENIOR_PLACE_LABEL}</span>
                        )}
                        {e.cafe_place && (
                          <span className="px-2 py-0.5 bg-orange-100 dark:bg-orange-900/40 text-orange-900 dark:text-orange-200 rounded">☕ {CAFE_PLACE_LABEL}</span>
                        )}
                        <span className="text-slate-500">主催: {organizerLabel(e)}</span>
                        {info && info.type !== 'civic_group' && (
                          <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-slate-600">{TYPE_LABEL[info.type] ?? info.type}</span>
                        )}
                        {e.online_flag && <span className="px-2 py-0.5 bg-sky-100 dark:bg-sky-900 rounded">オンライン</span>}
                        {e.location && <span className="text-slate-500">📍 {e.location}</span>}
                      </div>
                    </div>
                  </Link>
                  {canEditRow(e) && (
                    <Link
                      href={`/events/${e.id}/edit`}
                      className="absolute right-3 bottom-2 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 underline"
                    >
                      {e.flyer_image_url ? '編集' : '編集（画像なし）'}
                    </Link>
                  )}
                  {members.length > 1 && (
                <div className="-mt-2 pb-3 flex flex-wrap items-center gap-1 pl-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>情報元（{members.length}）：</span>
                  {memberSourceLinks(members).map((s) => (
                    <Link key={s.id} href={`/events/${s.id}`} className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/30 underline-offset-2 hover:underline">{s.label}</Link>
                  ))}
                </div>
              )}
                  </div>
                </RevealItem>
              )
  }

  return (
    <div className="space-y-3">
      {groups.map(([key, g]) => {
        // 今月は「今日より前」を畳み、今日以降を先頭に出す（月末のイベントを見るのに月初からスクロールしなくて済むように。2026-09-17 中司さん指示）
        const isThisMonth = key === thisMonthKey
        const past = isThisMonth ? g.items.filter((e) => ymdFmt.format(new Date(e.start_at)) < today) : []
        const upcoming = isThisMonth ? g.items.filter((e) => ymdFmt.format(new Date(e.start_at)) >= today) : g.items
        return (
        <details
          key={key}
          open={isThisMonth}
          onToggle={() => requestReveal()}
          className="group bg-slate-50 dark:bg-slate-950/40 border-2 border-slate-300 dark:border-slate-700 rounded-xl overflow-hidden"
        >
          <summary className="cursor-pointer select-none px-4 py-2.5 flex items-center justify-between text-sm font-semibold bg-slate-100 dark:bg-slate-950/40 hover:bg-slate-200 dark:hover:bg-slate-900 transition-colors">
            <span>{g.label}</span>
            <span className="flex items-center gap-2 text-xs font-normal text-slate-500">
              {g.items.length}件
              <span className="inline-block transition-transform group-open:rotate-180">▾</span>
            </span>
          </summary>
          {past.length > 0 && (
            <details className="group/past border-b border-slate-200 dark:border-slate-800" onToggle={() => requestReveal()}>
              <summary className="cursor-pointer select-none px-4 py-2 text-xs text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800/50 flex items-center justify-between">
                <span>終了した {past.length} 件（{Number(ymdFmt.format(new Date(past[0].start_at)).slice(8, 10))}日〜{Number(ymdFmt.format(new Date(past[past.length - 1].start_at)).slice(8, 10))}日）を表示</span>
                <span className="inline-block transition-transform group-open/past:rotate-180">▾</span>
              </summary>
              <ul className="space-y-3 p-3 opacity-70">{past.map(renderItem)}</ul>
            </details>
          )}
          {isThisMonth && upcoming.length === 0 && (
            <p className="px-4 py-3 text-xs text-slate-500">今月の今日以降のイベントはありません（来月は下の月をタップ）</p>
          )}
          <ul className="space-y-3 p-3 empty:hidden">{upcoming.map(renderItem)}</ul>
        </details>
        )
      })}
    </div>
  )
}
