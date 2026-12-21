'use client'

import { useState } from 'react'
import { Copy, Check, MessageCircle } from 'lucide-react'

const SITE_BASE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://cidao.vercel.app'

/** 答えてもらうためのリンク。コピーと LINE で送るボタン（作った人と、作った直後に出す） */
export function ShareBox({ pollId, title, justCreated }: { pollId: string; title: string; justCreated: boolean }) {
  const [copied, setCopied] = useState(false)
  const url = `${SITE_BASE}/chousei/${pollId}`

  const text = `日程調整「${title}」にご回答ください（ログインは不要です）\n${url}`

  return (
    <section className="space-y-2 rounded-2xl border-2 border-sky-300 bg-sky-50 p-4 dark:border-sky-800 dark:bg-sky-950">
      <h2 className="text-base font-bold text-sky-900 dark:text-sky-100">
        {justCreated ? 'できました。このリンクを送ってください' : '答えてもらうリンク'}
      </h2>
      <p className="break-all rounded-lg bg-white px-3 py-2 font-mono text-base text-slate-800 dark:bg-slate-900 dark:text-slate-100">{url}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            } catch {
              window.prompt('このリンクをコピーしてください', url)
            }
          }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#17324F] px-4 text-base font-semibold text-white hover:opacity-90"
        >
          {copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
          {copied ? 'コピーしました' : '案内の文とリンクをコピー'}
        </button>
        <a
          href={`https://line.me/R/share?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#06C755] px-4 text-base font-semibold text-white hover:opacity-90"
        >
          <MessageCircle aria-hidden className="size-4" />
          LINE で送る
        </a>
      </div>
      {justCreated && (
        <p className="text-sm text-sky-900 dark:text-sky-200">
          このページは、あとから「日程調整」の「自分が作った日程調整」から開けます。
        </p>
      )}
    </section>
  )
}
