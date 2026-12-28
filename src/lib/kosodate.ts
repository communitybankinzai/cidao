// 「子育て」の目印（events.kosodate）。育児をする親に向けた催し（子育て相談・子育て講座など）。
// 付け方の元は DB の関数 public.suggest_kosodate（migration 20261228110000）。ここにはその結果の使い方だけを置く。
// 子どもの居場所（child_place）は「子どもが行く・親子で集まる場」で、こちらとは別の列。親子で参加するものは両方を付けてよい。

export const KOSODATE_LABEL = '子育て（親向け）'
export const KOSODATE_DESC = '子育て相談・子育て講座・保護者向けの説明会など、育児をする人のための催し'

// 登録・編集フォーム：''＝自動（編集では今の値を触らない）／yes＝親向け／none＝ちがう（どちらも人が決めた）
export type KosodateInput = '' | 'yes' | 'none'

export function kosodateColumns(raw: unknown): { kosodate?: boolean; kosodate_checked?: boolean } {
  if (raw === 'yes') return { kosodate: true, kosodate_checked: true }
  if (raw === 'none') return { kosodate: false, kosodate_checked: true }
  return {}
}

export function kosodateInitialInput(event: { kosodate?: boolean | null; kosodate_checked?: boolean | null }): KosodateInput {
  if (!event.kosodate_checked) return ''
  return event.kosodate ? 'yes' : 'none'
}
