// 団体ページの「活動に参加したい」申し出の欄を出すか・見出しを何にするか（2026-12-20 事業主決定A「届け先で分ける」）。
// それまでは募集の状況が未設定（unknown）でも「この団体で活動したい人を募集しています」と出していた。
// 取り込みで載せた団体（代表者が本登録していない）は届け先がなく、申し出は団体に届かないので欄ごと出さない。
import { isAwaitingRepresentative } from './org-placeholder'

export type InterestPrompt = { title: string; loggedOutNote: string }

export function interestPrompt(recruitmentStatus: string | null | undefined, representativeId: string | null | undefined): InterestPrompt | null {
  // 団体が「募集していない」「紹介・招待のみ」を選んでいるときは出さない（/orgs/[id]/edit の「メンバー募集状況」）
  if (recruitmentStatus === 'closed' || recruitmentStatus === 'invitation_only') return null
  // 代表者がまだいない団体は、申し出の届け先がない
  if (isAwaitingRepresentative(representativeId)) return null
  if (recruitmentStatus === 'open') {
    return {
      title: 'この団体で活動したい人を募集しています',
      loggedOutNote: '登録メンバーになると、この団体に「活動に参加したい」と申し出ることができます。',
    }
  }
  return {
    title: 'この団体の活動に関心がある方へ',
    loggedOutNote: '登録メンバーになると、この団体に「活動に参加したい」と伝えることができます。',
  }
}

/** 申し出を受け付けてよい団体か（サーバー側の確認用。画面で欄を出さない団体へ直接送られた場合も止める）。 */
export function acceptsInterest(recruitmentStatus: string | null | undefined, representativeId: string | null | undefined): boolean {
  return interestPrompt(recruitmentStatus, representativeId) !== null
}
