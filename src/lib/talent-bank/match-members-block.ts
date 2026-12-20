// マッチング相談「メンバーを探す」（/api/agents/a7-members）に渡す登録メンバー一覧を作る（2026-12-20）。
// それまでは旧表 member_profiles_pr を読んでいたが、人材ページ（/talent）は 2026-09-15 から talent_profiles に
// 移っていて、AI に見える人と紹介文がずれていた。人材ページと同じ「公開中の紹介」（search_talent_profiles）を使う。
// 渡すのは人材ページの個人ページで誰でも見られる項目だけ（state が answered のもの）。
import type { ProfileSearchRow } from './types'

/** AI に渡す項目（人材ページの個人ページに出る項目のうち、相手を探すのに役立つもの）。 */
export const MATCH_FIELDS = [
  ['activities', '活動内容'],
  ['can_do', 'できること'],
  ['strengths', '得意なこと'],
  ['qualifications', '資格等'],
  ['accepts_requests', '依頼を受けられる内容'],
  ['paid_or_free', '有償・無償の条件'],
  ['areas', '活動可能地域'],
  ['available_times', '活動可能時間帯'],
  ['can_help', '協力できること'],
  ['looking_for', '探している人'],
  ['want_to_do_together', '一緒にやりたいこと'],
] as const

const MAX_PER_FIELD = 200

function oneLine(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

type Row = Pick<ProfileSearchRow, 'member_id' | 'display_name' | 'summary_short' | 'fields_json' | 'tags'>

/**
 * 公開中の紹介から AI 用の一覧を作る。
 * closedMemberIds：「声がけを受け付けない」にしている人（member_profiles_pr.message_acceptance = 'closed'）。従来どおり除く。
 * 同じ人の紹介が複数あるときは最初の1件だけ使う。
 */
export function buildMatchMembersBlock(rows: Row[], closedMemberIds: Set<string>): { block: string; count: number } {
  const seen = new Set<string>()
  const parts: string[] = []
  for (const r of rows) {
    if (closedMemberIds.has(r.member_id) || seen.has(r.member_id)) continue
    seen.add(r.member_id)
    const name = r.fields_json?.display_name?.value || r.display_name
    const lines = [`[${r.member_id}] ${name}`]
    if (r.summary_short) lines.push(`  紹介: ${oneLine(r.summary_short, 240)}`)
    const tags = (r.tags ?? []).map((t) => t.label).filter(Boolean)
    if (tags.length) lines.push(`  タグ: ${tags.join(', ')}`)
    for (const [key, label] of MATCH_FIELDS) {
      const f = r.fields_json?.[key]
      if (f?.state === 'answered' && f.value) lines.push(`  ${label}: ${oneLine(f.value, MAX_PER_FIELD)}`)
    }
    parts.push(lines.join('\n'))
  }
  return { block: parts.join('\n'), count: parts.length }
}
