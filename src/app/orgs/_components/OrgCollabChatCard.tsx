// 団体どうしの交流の場（LINE オープンチャット「印西市民活動団体コラボ」）への入り口。
// 運営は SMILE Family さん。CBI は参加の呼びかけを手伝う立場なので、運営者を明記する。
// 参加リンクが変わったら OPENCHAT_URL だけ直す。
export const OPENCHAT_URL = 'https://line.me/ti/g2/DWCiqRw4g43zv8cvAXYKQEeTXSmUFhnukXn6Dw'

export default function OrgCollabChatCard() {
  return (
    <section
      aria-labelledby="org-collab-chat-title"
      className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 sm:flex-1">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">団体どうしの交流の場</p>
          <h2 id="org-collab-chat-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
            LINEオープンチャット<span className="whitespace-nowrap">「印西市民活動団体コラボ」</span>
          </h2>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            イベントのお知らせ、「一緒にやりませんか」の呼びかけ、活動の困りごとの相談に。参加無料・団体名＋呼び名で参加できます。
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-500">運営：SMILE Family さん</p>
        </div>
        <a
          href={OPENCHAT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 self-start sm:self-auto items-center h-10 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium transition"
        >
          参加する（LINEが開きます）
        </a>
      </div>
    </section>
  )
}
