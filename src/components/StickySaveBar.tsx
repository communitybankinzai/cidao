'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

/**
 * 画面の下（下タブのすぐ上）にいつも見えている「保存する」の帯（2026-12-12 事業主決定A）。
 * - 事業主「それはわからないですよ…」：押しただけで保存される欄は、押す前の人には保存の仕方が分からなかった
 * - マイページの通知の欄とプロフィール編集の画面で、保存の仕方を「変えたら下の『保存する』を押す」にそろえる
 * - 見た目だけの部品。何を保存するかは使う側が決める
 */
export function StickySaveBar({
  dirty,
  saving,
  message,
  hint,
  spacer = true,
  children,
}: {
  /** まだ保存していない変更があるか */
  dirty: boolean
  /** 保存の最中か */
  saving: boolean
  /** 保存のあとの結果（成功・失敗） */
  message?: { ok: boolean; text: string } | null
  /** 何も変えていないときに左に出す文 */
  hint?: string
  /** 帯の高さぶんの空きをその場に置くか（帯をページの途中に置くときは false にして、末尾に空きを作る） */
  spacer?: boolean
  /** 右に置くボタン */
  children: ReactNode
}) {
  const left = saving ? (
    <span className="text-slate-600 dark:text-slate-300">保存中…</span>
  ) : message && !message.ok ? (
    // 保存できなかった理由は、「未保存」より先に出す（理由が見えないと、何度押しても同じになる）
    <span className="text-red-600">{message.text}</span>
  ) : dirty ? (
    <span className="font-semibold text-amber-700 dark:text-amber-300">まだ保存していない変更があります</span>
  ) : message ? (
    <span className={message.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}>
      {message.ok ? '✓ ' : ''}
      {message.text}
    </span>
  ) : (
    <span className="text-slate-500">{hint ?? '変更はありません'}</span>
  )

  return (
    <>
      {/* 帯は fixed で浮いているため、ページの末尾が帯の下に隠れないよう同じ高さを空ける */}
      {spacer && <div aria-hidden className="h-16 shrink-0" />}
      <div
        className={`fixed inset-x-0 z-40 border-t px-4 py-2 shadow-[0_-2px_6px_rgba(0,0,0,0.06)] ${
          dirty
            ? 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950'
            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
        }`}
        // 下タブ（高さ3.5rem＋iPhoneの下の余白）のすぐ上に置く
        style={{ bottom: 'calc(3.5rem + env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <p aria-live="polite" className="min-w-0 text-xs leading-snug">
            {left}
          </p>
          <div className="flex shrink-0 items-center gap-2">{children}</div>
        </div>
      </div>
    </>
  )
}

/** 帯の「保存する」ボタンの見た目（変更があるときだけ青く目立たせる） */
export function saveButtonClass(active: boolean): string {
  return `min-h-10 rounded-lg px-5 text-sm font-semibold transition ${
    active
      ? 'bg-sky-600 text-white shadow hover:bg-sky-700'
      : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
  }`
}

/**
 * 保存していない変更があるまま画面を離れようとしたら、確かめる。
 * - ページを閉じる・再読み込み：ブラウザの確認（iPhone の Safari と LINE の中の画面では出ないことがある）
 * - アプリ内のリンク（下タブなど）：押したときに確認を出す。同じページの中の移動（#push など）は止めない
 */
export function useLeaveGuard(dirty: boolean) {
  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!dirtyRef.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    function onClick(e: MouseEvent) {
      if (!dirtyRef.current || e.defaultPrevented) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank') return
      const url = new URL(a.href, location.href)
      if (url.origin === location.origin && url.pathname === location.pathname) return
      if (!window.confirm('まだ保存していない変更があります。保存せずにこのページを離れますか？')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [])
}

/**
 * フォームの中に置く帯（プロフィール編集の画面用）。
 * - 入力が変わったら「まだ保存していない変更があります」を出し、離れるときに確かめる
 * - 「保存する」はいつでも押せる（ボタンで選ぶ部品は入力の変化を拾えないことがあるため、押せなくはしない）
 */
export function FormStickySaveBar({ label, cancel }: { label: string; cancel?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [dirty, setDirty] = useState(false)
  // 保存の最中は、フォームの送信状態（useFormStatus）で分かる。失敗して戻ってきたときも自然に終わる
  const { pending: saving } = useFormStatus()
  useLeaveGuard(dirty && !saving)

  useEffect(() => {
    const form = ref.current?.closest('form')
    if (!form) return
    const onChange = () => setDirty(true)
    // 送ったら「未保存」は消す（失敗したときは、画面がエラーの表示とともに開き直される）
    const onSubmit = () => setDirty(false)
    form.addEventListener('input', onChange)
    form.addEventListener('change', onChange)
    form.addEventListener('submit', onSubmit)
    return () => {
      form.removeEventListener('input', onChange)
      form.removeEventListener('change', onChange)
      form.removeEventListener('submit', onSubmit)
    }
  }, [])

  return (
    <div ref={ref}>
      <StickySaveBar dirty={dirty && !saving} saving={saving} hint="入力が終わったら、右の「保存する」を押してください">
        {cancel}
        <button type="submit" className={saveButtonClass(true)}>
          {label}
        </button>
      </StickySaveBar>
    </div>
  )
}
