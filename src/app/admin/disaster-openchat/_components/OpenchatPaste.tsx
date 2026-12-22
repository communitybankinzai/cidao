'use client'

// 「オプチャの書き込みを貼る」の画面の部品（2026-12-22）。貼る → 書き込みに分けて確かめる（名前を消す）→ AI に読ませる → 一覧で公開を決める
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { parseOpenchatPaste, type PastedMessage } from '@/lib/disaster-openchat-paste'
import { hideOpenchatReport, publishOpenchatReport, relocateOpenchatReport, submitOpenchatPaste } from '../actions'

const MAX = 15

function todayJst() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date())
}

type Draft = PastedMessage & { use: boolean }

export function PasteForm() {
  const router = useRouter()
  const [raw, setRaw] = useState('')
  const [date, setDate] = useState(todayJst())
  const [chat, setChat] = useState('交通情報')
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const chosen = (drafts ?? []).filter((d) => d.use && d.text.trim())

  const split = () => {
    const list = parseOpenchatPaste(raw, date)
    setDrafts(list.map((m) => ({ ...m, use: true })))
    setMessage(list.length ? '' : '書き込みが見つかりませんでした')
  }
  const update = (i: number, patch: Partial<Draft>) => setDrafts((prev) => prev && prev.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const send = () => {
    if (!chosen.length) return
    if (chosen.length > MAX) { setMessage(`一度に読めるのは ${MAX} 件までです。チェックを外して減らしてください`); return }
    setMessage(`AI が ${chosen.length} 件を読んでいます（1件あたり数秒かかります）…`)
    startTransition(async () => {
      const result = await submitOpenchatPaste(chosen.map(({ date: d, time, text }) => ({ date: d, time, text })), chat)
      if (!result.ok) { setMessage(`読み取れませんでした：${result.error}`); return }
      const parts = [`読んだ ${result.read} 件`, `場所の分かった道路の情報 ${result.reports} 件`]
      if (result.noLocation) parts.push(`場所が分からない ${result.noLocation} 件`)
      if (result.none) parts.push(`道路の情報ではない ${result.none} 件`)
      if (result.skipped) parts.push(`前に読んだもの ${result.skipped} 件（読み直していません）`)
      if (result.errors.length) parts.push(`失敗 ${result.errors.length} 件：${result.errors.join(' / ')}`)
      setMessage(`${parts.join('・')}。下の一覧で確かめて「公開」を押してください。`)
      setRaw(''); setDrafts(null)
      router.refresh()
    })
  }

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-lg font-semibold">1. 書き込みを貼る</h2>
      <div className="flex flex-wrap gap-3 text-sm">
        <label>書き込みの日付 <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="ml-1 rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label>オプチャの名前（控え） <input value={chat} onChange={(e) => setChat(e.target.value)} className="ml-1 w-40 rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950" /></label>
      </div>
      <textarea
        value={raw} onChange={(e) => setRaw(e.target.value)} rows={8}
        placeholder={'例）\n07:08 栄橋凍結してます。追突事故あり\n08:43 464号の吉高交差点は凍結なし'}
        className="w-full rounded-md border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950"
      />
      <p className="text-xs text-slate-500">トーク履歴の保存（時刻・名前・本文）の形なら、名前は自動で消します。1件だけなら本文だけ貼れば、時刻は「いま」になります。</p>
      <button type="button" onClick={split} disabled={!raw.trim() || pending} className="rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">書き込みに分ける</button>

      {drafts && drafts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">2. 確かめる（名前やいらない書き込みが残っていたら直す・チェックを外す）</h3>
          <ul className="space-y-2">
            {drafts.map((d, i) => (
              <li key={i} className={`rounded-md border p-2 text-sm ${d.use ? 'border-sky-300 bg-sky-50 dark:bg-sky-950/30' : 'border-slate-200 opacity-60'}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <label><input type="checkbox" checked={d.use} onChange={(e) => update(i, { use: e.target.checked })} /> 読ませる</label>
                  <label>時刻 <input type="time" value={d.time ?? ''} onChange={(e) => update(i, { time: e.target.value || null })} className="rounded border border-slate-300 px-1 dark:bg-slate-950" /></label>
                  <span className="text-xs text-slate-500">{d.date}{d.time ? '' : '（時刻なし＝いま）'}</span>
                </div>
                <textarea value={d.text} onChange={(e) => update(i, { text: e.target.value })} rows={Math.min(6, d.text.split('\n').length + 1)} className="mt-1 w-full rounded border border-slate-300 p-1 dark:border-slate-700 dark:bg-slate-950" />
              </li>
            ))}
          </ul>
          <button type="button" onClick={send} disabled={!chosen.length || pending} className="rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {pending ? '読み取り中…' : `AI に読ませる（${chosen.length} 件・約 ${chosen.length} 円）`}
          </button>
        </div>
      )}
      {message && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">{message}</p>}
    </section>
  )
}

export type ReviewItem = {
  id: string; postedAt: string; text: string; kind: string; cause: string; place: string; basis: string; summary: string
  lat: number; lng: number; unlocated: boolean; state: 'waiting' | 'public' | 'unlocated' | 'lowConfidence'
}

const STATE_BADGE: Record<ReviewItem['state'], { label: string; cls: string }> = {
  waiting: { label: '確認待ち（伏せ中）', cls: 'bg-amber-100 text-amber-900' },
  public: { label: '公開中', cls: 'bg-emerald-100 text-emerald-900' },
  unlocated: { label: '場所が分からない（伏せ中）', cls: 'bg-rose-100 text-rose-900' },
  lowConfidence: { label: '確度が低く地図に出ていない', cls: 'bg-slate-200 text-slate-800' },
}

export function ReviewList({ items }: { items: ReviewItem[] }) {
  if (!items.length) return <p className="text-sm text-slate-500">まだありません。</p>
  return <ul className="space-y-3">{items.map((item) => <ReviewRow key={item.id} item={item} />)}</ul>
}

function ReviewRow({ item }: { item: ReviewItem }) {
  const router = useRouter()
  const [place, setPlace] = useState(item.unlocated ? '' : item.place)
  const [note, setNote] = useState('')
  const [pending, startTransition] = useTransition()
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) => startTransition(async () => {
    const r = await fn()
    setNote(r.ok ? r.message : r.error)
    if (r.ok) router.refresh()
  })
  const badge = STATE_BADGE[item.state]
  return (
    <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>{badge.label}</span>
        <span className="text-xs text-slate-500">{item.postedAt}</span>
      </div>
      {item.text && <p className="whitespace-pre-wrap rounded bg-slate-50 p-2 dark:bg-slate-950">{item.text}</p>}
      <p>
        <strong>AI の読み取り：</strong>{item.kind}{item.cause ? `・${item.cause}` : ''}／場所「{item.place}」
        {item.summary ? `／${item.summary}` : ''}
      </p>
      <p className="text-xs text-slate-500">場所の根拠：{item.basis}
        {!item.unlocated && Number.isFinite(item.lat) && (
          <> ／ <a className="underline" target="_blank" rel="noopener noreferrer" href={`https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lng}#map=17/${item.lat}/${item.lng}`}>置いた場所を地図で見る</a></>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {item.state !== 'public' && !item.unlocated && (
          <button type="button" disabled={pending} onClick={() => run(() => publishOpenchatReport(item.id))} className="rounded-md bg-emerald-700 px-3 py-1.5 text-white disabled:opacity-40">公開する</button>
        )}
        {item.state === 'public' && (
          <button type="button" disabled={pending} onClick={() => run(() => hideOpenchatReport(item.id))} className="rounded-md border border-slate-400 px-3 py-1.5 disabled:opacity-40">伏せる</button>
        )}
        <input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="地名（例：栄橋・吉高交差点）" className="w-48 rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950" />
        <button type="button" disabled={pending || place.trim().length < 2} onClick={() => run(() => relocateOpenchatReport(item.id, place))} className="rounded-md border border-sky-600 px-3 py-1.5 text-sky-800 disabled:opacity-40 dark:text-sky-200">この地名で場所を探し直す</button>
      </div>
      {note && <p className="text-xs text-amber-800 dark:text-amber-200">{note}</p>}
    </li>
  )
}
