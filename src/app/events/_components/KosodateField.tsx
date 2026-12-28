import { KOSODATE_DESC, KOSODATE_LABEL, type KosodateInput } from '@/lib/kosodate'

const inp = 'w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm'

// 登録・編集フォームの「子育て（親向け）」の選択欄（events.kosodate）。
// ''（自動）のままなら、新規登録は題名から DB が判定し、編集では今の値を触らない。
// ここで選んだ値は、題名からの自動判定より優先される。
export function KosodateField({
  defaultValue = '',
  autoValue = false,
}: {
  defaultValue?: KosodateInput
  // 編集画面で、人が決めていないが自動判定で目印が付いているとき true（案内の文に使う）
  autoValue?: boolean
}) {
  return (
    <div className="space-y-1">
      <label htmlFor="kosodate" className="text-sm font-medium">{KOSODATE_LABEL}</label>
      <select id="kosodate" name="kosodate" defaultValue={defaultValue} className={inp}>
        <option value="">自動（題名から判定します）</option>
        <option value="yes">{KOSODATE_LABEL}（{KOSODATE_DESC}）</option>
        <option value="none">親向けではない</option>
      </select>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        イベントカレンダーの「子育て（親向け）」の絞り込みに載せるかどうかの目印です。育児をする人のための相談・講座などが対象です。子どもが行く・親子で集まる場は「子どもの居場所」を選んでください（両方選べます）。
        {autoValue && defaultValue === '' && <> いまは自動判定で「{KOSODATE_LABEL}」になっています。</>}
      </p>
    </div>
  )
}
