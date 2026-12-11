// 登録・プロフィール編集の「住んでいる町」の選び欄（2026-12-11 新井さんの意見→事業主決定A）。
// 「市民か関係人口か」の2択をやめ、町名の選び欄1つにした。先頭が「市外」、その下に町名。
// 町名を選んだ人は市民（citizen）、市外を選んだ人は関係人口（related_population）として記録する。
// 町名は member_residence に入れる（マイページの「住んでいる町のお知らせ」と同じ場所）。
import { isGomiTown } from './gomi'

/** 「市外（在勤・在学・出身など）」を表す値（町名と重ならない文字列） */
export const OUTSIDE_CHOICE = '__outside'

export type ResidenceChoice = {
  residency_type: 'citizen' | 'related_population'
  /** 市外のときは null */
  town: string | null
}

/** 送られてきた選び欄の値を読む。空・知らない値は null（そのときは今の記録を変えない） */
export function parseResidenceChoice(value: unknown): ResidenceChoice | null {
  if (value === OUTSIDE_CHOICE) return { residency_type: 'related_population', town: null }
  if (isGomiTown(value)) return { residency_type: 'citizen', town: value }
  return null
}

/**
 * 画面を開いたときに選んでおく値。
 * 町名が登録済みならその町名、関係人口なら「市外」、市民で町名が無い人は空（選んでもらう）。
 */
export function initialResidenceChoice(
  residencyType: string | null | undefined,
  town: string | null | undefined,
): string {
  if (town && isGomiTown(town)) return town
  if (residencyType === 'related_population') return OUTSIDE_CHOICE
  return ''
}
