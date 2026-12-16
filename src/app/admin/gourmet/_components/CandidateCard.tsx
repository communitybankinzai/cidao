'use client'

// 食レポの候補 1投稿＝1行。お店ごとにチェックと「選んだお店」（変えられる）を並べ、「選んだものを承認」の1タップで地図に出す
import { useState, useTransition } from 'react'
import { approveSelected, lookupByHandleAction, rejectPost, rejectSelected, requestAddressResearch, searchShopsAction } from '../actions'
import { instagramShortcode } from '@/lib/gourmet'
import type { FormMeta, StoredShop } from '@/lib/gourmet-candidates'
import type { ShopMatch } from '@/lib/gourmet-crawl'
import { NewShopPanel } from './NewShopPanel'
import { hintAreaClass, isKitchenCar } from '@/lib/gourmet-area-class'

type Props = {
  id: string
  postUrl: string
  source: string
  authorHandle: string | null
  postedAt: string | null
  moreShops: boolean
  holdReason: string
  shops: StoredShop[]
  formMeta: FormMeta | null
  platform?: string
}

const TONE: Record<string, string> = { positive: '好意的', neutral: '中立', negative: '批判的' }
const CONF: Record<string, string> = { high: '高', mid: '中', low: '低' }

export function CandidateCard(p: Props) {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<string | null>(null)
  // お店ごとの選択（チェック・選んだお店の参照）。決まったお店は操作しない
  const [checked, setChecked] = useState<boolean[]>(p.shops.map((s) => !s.decision && Boolean(s.chosen_ref)))
  const [refs, setRefs] = useState<string[]>(p.shops.map((s) => s.chosen_ref ?? s.matches[0]?.ref ?? ''))
  const [adding, setAdding] = useState<number | null>(null) // 「地図に足して承認」の小窓を開いているお店
  // 照合の候補（「お店を探す」で入れ替えられる）と、探す欄の文字
  const [found, setFound] = useState<ShopMatch[][]>(p.shops.map((s) => s.matches))
  const [queries, setQueries] = useState<string[]>(p.shops.map((s) => s.name))
  const isForm = p.source === 'form'
  // URL だけの Instagram の食レポ：投稿をここで見る（公式の埋め込み）・アカウント名から読む（2026-12-16）
  const igCode = isForm && p.platform === 'instagram' ? instagramShortcode(p.postUrl) : null
  const [showEmbed, setShowEmbed] = useState(false)
  const [handle, setHandle] = useState(p.authorHandle ?? '')
  const undecided = p.shops.every((s) => !s.decision)
  const search = (i: number) => start(async () => {
    const r = await searchShopsAction(queries[i] ?? '')
    if (!r.ok) { setMsg(r.message); return }
    setMsg(r.matches.length ? null : `「${queries[i]}」に当たるお店が地図にありません。「地図に足して承認」で足せます`)
    setFound((f) => f.map((v, k) => (k === i ? r.matches : v)))
    setRefs((x) => x.map((v, k) => (k === i ? r.matches[0]?.ref ?? '' : v)))
    setChecked((c) => c.map((v, k) => (k === i ? r.matches.length > 0 : v)))
  })
  const held = Boolean(p.holdReason)

  const run = (fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => { const r = await fn(); setMsg(r.message) })
  const picks = () => p.shops.map((s, i) => ({ s, i })).filter(({ s, i }) => checked[i] && !s.decision && refs[i]).map(({ i }) => ({ index: i, ref: refs[i] }))

  return (
    <li className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <a href={p.postUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 dark:text-sky-400 hover:underline">元の投稿を開く ↗</a>
        <span className="text-slate-500">{isForm ? `食レポマップから（お店が未定）${p.authorHandle ? `・@${p.authorHandle}` : ''}` : p.source === 'instagram-account' ? `@${p.authorHandle ?? '?'}（監視アカウント）` : '#印西 の検索'}</span>
        {isForm && p.formMeta?.sns_ok && <span className="rounded bg-sky-100 dark:bg-sky-900/40 px-2 py-0.5 text-xs">CBIのSNSで紹介してよい</span>}
        {p.postedAt && <span className="text-slate-500">{new Date(p.postedAt).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}</span>}
        {p.shops.length > 1 && <span className="rounded bg-amber-100 dark:bg-amber-900/40 px-2 py-0.5 text-xs">複数店の投稿（{p.shops.length}店）</span>}
      </div>
      {isForm && p.formMeta?.comment && <p className="text-sm text-slate-700 dark:text-slate-200">ひとこと：{p.formMeta.comment}</p>}
      {igCode && (
        <div className="space-y-2 rounded border border-slate-200 dark:border-slate-800 p-2">
          <button type="button" onClick={() => setShowEmbed((v) => !v)} className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline">
            {showEmbed ? '投稿を閉じる' : '投稿をここで見る（本文の店名を確かめる）'}
          </button>
          {showEmbed && (
            <iframe title="元の投稿" src={`https://www.instagram.com/p/${igCode}/embed/captioned/`} loading="lazy"
              className="block w-full max-w-[400px] h-[640px] rounded border border-slate-200 dark:border-slate-800 bg-white" />
          )}
          {undecided && !held && (
            <div className="flex flex-wrap items-center gap-1">
              <input type="text" value={handle} placeholder="投稿した人のアカウント名（@なし）" aria-label="投稿した人のアカウント名"
                onChange={(e) => setHandle(e.target.value)}
                className="min-w-0 flex-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1 text-sm" />
              <button type="button" disabled={pending} onClick={() => run(() => lookupByHandleAction(p.id, handle))}
                className="rounded border border-sky-600 px-2 py-1 text-xs font-semibold text-sky-700 dark:text-sky-400 disabled:opacity-40">{handle.trim() ? 'アカウント名から読む' : 'これまでの投稿者から探す'}</button>
              <span className="w-full text-xs text-slate-400">空のまま押すと、これまで食レポを出した人（最大20アカウント）から探します。見つからなければ、投稿の上に出ているアカウント名を入れて押してください（ビジネス／クリエイターのアカウントだけ読めます）</span>
            </div>
          )}
        </div>
      )}
      {held && <p className="rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-sm text-rose-800 dark:text-rose-200">承認できません：{p.holdReason}</p>}
      {p.moreShops && <p className="text-sm text-amber-700 dark:text-amber-300">ほかにもお店があります（11店以上）。元の投稿を見て、必要なら食レポマップから足してください。</p>}
      <ul className="space-y-2">
        {p.shops.map((s, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 text-sm border-t border-slate-100 dark:border-slate-800 pt-2">
            <input type="checkbox" aria-label={`${s.name}を選ぶ`} disabled={Boolean(s.decision)} checked={checked[i]} onChange={(e) => setChecked((c) => c.map((v, k) => (k === i ? e.target.checked : v)))} />
            <span className="font-medium">{s.name || '（店名なし）'}</span>
            <span className="text-slate-500">{s.area_hint}</span>
            <span className="text-xs text-slate-500">論調 {TONE[s.tone] ?? s.tone}・確度 {CONF[s.confidence] ?? s.confidence}</span>
            {s.decision ? (
              <span className={`text-xs font-semibold ${s.decision === 'approved' ? 'text-emerald-700' : 'text-slate-500'}`}>{s.decision === 'approved' ? '承認済み' : '却下'}</span>
            ) : found[i].length ? (
              <select className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-1 py-0.5 text-xs" value={refs[i]} onChange={(e) => setRefs((r) => r.map((v, k) => (k === i ? e.target.value : v)))}>
                {found[i].map((m) => <option key={m.ref} value={m.ref}>{m.name}（{m.municipality ?? ''}{m.area === 'near' ? '・周辺' : ''}）</option>)}
              </select>
            ) : (
              hintAreaClass(s.area_hint) === 'out' ? (
                <span className="text-xs text-rose-700 dark:text-rose-300">県外のお店です（千葉県の外・地図に載せられません）。確認・却下だけできます</span>
              ) : (
              <>
                <span className="text-xs text-slate-500">地図にないお店</span>
                {isKitchenCar(s) ? (
                  <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs text-slate-600 dark:text-slate-300">キッチンカーは住所が決まらないため、住所の自動調べの対象外です（載せるなら「地図に足して承認」で手入力）</span>
                ) : !s.name ? null : s.research_requested_at ? (
                  <span className="rounded bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 px-2 py-0.5 text-xs text-sky-800 dark:text-sky-200">住所を調査中（結果が出れば自動で登録します）</span>
                ) : (
                  !held && (
                    <button type="button" disabled={pending} onClick={() => run(() => requestAddressResearch(p.id, i))} className="rounded border border-sky-600 px-2 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-400 disabled:opacity-40">
                      住所を調べて自動登録
                    </button>
                  )
                )}
                {s.research_note && <span className="text-xs text-amber-700 dark:text-amber-300">前回の調査：{s.research_note}</span>}
                {!held && (
                  <button type="button" onClick={() => setAdding(adding === i ? null : i)} className="rounded border border-emerald-600 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {adding === i ? '閉じる' : '地図に足して承認'}
                  </button>
                )}
              </>
              )
            )}
            {isForm && !s.decision && !held && (
              <span className="flex w-full flex-wrap items-center gap-1">
                <input type="search" value={queries[i] ?? ''} placeholder="店名でお店を探す" aria-label="店名でお店を探す"
                  onChange={(e) => setQueries((q) => q.map((v, k) => (k === i ? e.target.value : v)))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(i) } }}
                  className="min-w-0 flex-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1 text-sm" />
                <button type="button" disabled={pending} onClick={() => search(i)} className="rounded border border-sky-600 px-2 py-1 text-xs font-semibold text-sky-700 dark:text-sky-400 disabled:opacity-40">お店を探す</button>
              </span>
            )}
            {adding === i && !s.decision && !held && <NewShopPanel candidateId={p.id} index={i} initialName={s.name} onClose={() => setAdding(null)} />}
            <span className="w-full text-xs text-slate-400">{s.reason}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending || held || picks().length === 0} onClick={() => run(() => approveSelected(p.id, picks()))}
          className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">選んだものを承認</button>
        <button type="button" disabled={pending || !checked.some((c, i) => c && !p.shops[i].decision)} onClick={() => run(() => rejectSelected(p.id, checked.map((c, i) => (c ? i : -1)).filter((i) => i >= 0)))}
          className="rounded border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-sm disabled:opacity-40">選んだお店を却下</button>
        <button type="button" disabled={pending} onClick={() => run(() => rejectPost(p.id))}
          className="rounded border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-sm">投稿ごと却下</button>
      </div>
      {msg && <p className="text-sm text-slate-600 dark:text-slate-300">{msg}</p>}
    </li>
  )
}
