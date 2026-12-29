import 'server-only'
import { createTalentBankClient, createTalentBankServiceClient } from '../db'
import type { ProfileSearchRow } from '../types'
import { ProfileError } from './validation'

export type ProfileSearch = { q?: string; tag?: string; area?: string }
export function searchConditions({ q = '', tag = '', area = '' }: ProfileSearch) {
  const pattern = (text: string) => {
    const normalized = text.normalize('NFKC').trim().slice(0, 100)
    return normalized ? `%${normalized.replace(/[\\%_]/g, '\\$&')}%` : ''
  }
  return { p_q: pattern(q), p_tag: tag.trim().slice(0, 100), p_area: pattern(area) }
}
export async function searchPublicProfiles(filters: ProfileSearch = {}) {
  const db = await createTalentBankClient()
  const result = await db.rpc('search_talent_profiles', searchConditions(filters))
  if (result.error) throw new ProfileError('storage_unavailable')
  return result.data ?? []
}
// 新着の印（2026-12-30 事業主指示「新着がわかるようにして」）：初めて公開した日から NEW_ARRIVAL_DAYS 日以内の人を新着とする。
// 公開の記録のうちいちばん古い日を使うので、紹介を直して公開し直した人は新着に戻らない。返すのは「新着の人の profile_id → 初めて公開した日時」
export const NEW_ARRIVAL_DAYS = 14
export function newArrivalDates(rows: { profile_id: string; published_at: string }[], now: number) {
  const first = new Map<string, string>()
  for (const r of rows) {
    const known = first.get(r.profile_id)
    if (!known || Date.parse(r.published_at) < Date.parse(known)) first.set(r.profile_id, r.published_at)
  }
  const limit = now - NEW_ARRIVAL_DAYS * 86_400_000
  return new Map([...first].filter(([, at]) => Date.parse(at) >= limit))
}
// 公開の記録（publications）は本人と運営しか読めないので、サービス権限で日付だけを読む。渡すのは、見る人に一覧で出している人の id だけにすること。
// 読めなかったときは印を出さないだけにして、一覧は止めない
export async function newArrivalsAmong(profileIds: string[]) {
  if (!profileIds.length) return new Map<string, string>()
  try {
    const result = await createTalentBankServiceClient().from('publications').select('profile_id, published_at').in('profile_id', profileIds)
    if (result.error) return new Map<string, string>()
    return newArrivalDates(result.data ?? [], Date.now())
  } catch { return new Map<string, string>() }
}
// Viewer is the cookie-authenticated DB session. No supplied role can elevate access.
export async function getPublicProfile(identity: { subjectId: string } | { memberId: string }, viewer?: { memberId?: string }) {
  const db = await createTalentBankClient()
  if (viewer?.memberId) {
    const { data, error } = await db.auth.getUser()
    if (error || data.user?.id !== viewer.memberId) throw new ProfileError('unauthorized')
  }
  let query = db.from('talent_profiles').select('*').not('current_version_id', 'is', null)
  query = 'subjectId' in identity ? query.eq('subject_id', identity.subjectId) : query.eq('member_id', identity.memberId)
  const profiles = await query.order('updated_at', { ascending: false }).limit(1)
  if (profiles.error) throw new ProfileError('storage_unavailable')
  const profile = profiles.data?.[0]
  if (!profile?.current_version_id) return null
  const version = await db.from('talent_profile_versions').select('*').eq('id', profile.current_version_id).eq('status', 'published').maybeSingle()
  if (version.error) throw new ProfileError('storage_unavailable')
  if (!version.data) return null
  const links = await db.from('talent_profile_version_tags').select('tag_id').eq('version_id', version.data.id)
  if (links.error) throw new ProfileError('storage_unavailable')
  const ids = (links.data ?? []).map(t => t.tag_id)
  const tags = ids.length ? await db.from('talent_tags').select('*').in('id', ids) : { data: [], error: null }
  if (tags.error) throw new ProfileError('storage_unavailable')
  return { profile, version: version.data, tags: tags.data ?? [] }
}
// Suppress legacy duplicates before applying search, so a nonmatching new profile cannot reveal an old card.
export function withoutPublishedLegacy<T extends { member_id: string }>(legacy: T[], published: Pick<ProfileSearchRow, 'member_id'>[]) {
  const ids = new Set(published.map(p => p.member_id))
  return legacy.filter(p => !ids.has(p.member_id))
}
