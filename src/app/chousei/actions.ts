'use server'

// 日程調整（2026-12-21 事業主決定A）のサーバー処理。
// 表は RLS でポリシーなし（service_role だけ）にしてあるので、ここで必ず本人かどうかを確かめてから読み書きする。
// ・作る／直す／締め切る／消す … ログインした作った人だけ
// ・答える … ログインなし。答えた人だけが直せるよう、鍵（ランダムな文字）を返し、その sha256 だけを保存する

import { createHash, randomBytes } from 'crypto'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import {
  CHOUSEI_LIMITS,
  cleanText,
  optionsError,
  parseOptionLines,
  sanitizeAnswers,
} from '@/lib/chousei'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function db() {
  const s = createServiceClient()
  if (!s) throw new Error('いま保存できません（設定の不足）。しばらくしてからお試しください')
  return s
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user?.id ?? null
}

/** 作った人本人か確かめ、調整の行を返す。違えば止める */
async function requireOwner(pollId: string) {
  if (!UUID_RE.test(pollId)) throw new Error('調整が見つかりません')
  const uid = await currentUserId()
  if (!uid) throw new Error('ログインしてください')
  const { data, error } = await db().from('schedule_polls').select('id, owner_id').eq('id', pollId).maybeSingle()
  if (error) throw new Error(`読み込みに失敗しました: ${error.message}`)
  if (!data || data.owner_id !== uid) throw new Error('この調整を直せるのは、作った人だけです')
  return data
}

async function touch(pollId: string) {
  await db().from('schedule_polls').update({ updated_at: new Date().toISOString() }).eq('id', pollId)
  revalidatePath(`/chousei/${pollId}`)
}

// ───────── 作る ─────────

export async function createPoll(input: { title: string; description?: string; optionsText: string }): Promise<{ id: string }> {
  const uid = await currentUserId()
  if (!uid) throw new Error('作るには CiDAO へのログインが必要です')
  const s = db()

  // 会員の登録が済んでいるか（members の行が無いと作った人を記録できない）
  const { data: me } = await s.from('members').select('id').eq('id', uid).maybeSingle()
  if (!me) throw new Error('先に CiDAO の会員登録（プロフィール）を済ませてください')

  const title = cleanText(input.title, CHOUSEI_LIMITS.title, { required: true })
  if (!title) throw new Error(`題は1〜${CHOUSEI_LIMITS.title}字で入れてください`)
  const description = cleanText(input.description, CHOUSEI_LIMITS.description)
  if (description === undefined) throw new Error(`説明は${CHOUSEI_LIMITS.description}字までです`)
  const labels = parseOptionLines(input.optionsText ?? '')
  const err = optionsError(labels)
  if (err) throw new Error(err)

  // 1人が1日に作れる数（いたずら・まちがいの連打を止める）
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count } = await s.from('schedule_polls').select('id', { count: 'exact', head: true }).eq('owner_id', uid).gte('created_at', since)
  if ((count ?? 0) >= CHOUSEI_LIMITS.pollsPerDay) throw new Error(`作れるのは1日${CHOUSEI_LIMITS.pollsPerDay}件までです`)

  const { data: poll, error } = await s.from('schedule_polls').insert({ owner_id: uid, title, description }).select('id').single()
  if (error || !poll) throw new Error(`保存に失敗しました: ${error?.message ?? ''}`)
  const { error: oe } = await s
    .from('schedule_poll_options')
    .insert(labels.map((label, i) => ({ poll_id: poll.id, label, sort: i })))
  if (oe) {
    await s.from('schedule_polls').delete().eq('id', poll.id)
    throw new Error(`候補の保存に失敗しました: ${oe.message}`)
  }
  revalidatePath('/chousei')
  return { id: poll.id }
}

// ───────── 答える（ログインなし） ─────────

export async function submitResponse(input: {
  pollId: string
  name: string
  comment?: string
  answers: Record<string, unknown>
  responseId?: string
  editToken?: string
}): Promise<{ responseId: string; editToken: string }> {
  if (!UUID_RE.test(input.pollId)) throw new Error('調整が見つかりません')
  const s = db()
  const { data: poll } = await s.from('schedule_polls').select('id, closed_at').eq('id', input.pollId).maybeSingle()
  if (!poll) throw new Error('調整が見つかりません（消されたかもしれません）')
  if (poll.closed_at) throw new Error('この調整は締め切られました')

  const name = cleanText(input.name, CHOUSEI_LIMITS.name, { required: true })
  if (!name) throw new Error(`お名前は1〜${CHOUSEI_LIMITS.name}字で入れてください`)
  const comment = cleanText(input.comment, CHOUSEI_LIMITS.comment)
  if (comment === undefined) throw new Error(`ひとことは${CHOUSEI_LIMITS.comment}字までです`)

  const { data: opts } = await s.from('schedule_poll_options').select('id').eq('poll_id', poll.id)
  const answers = sanitizeAnswers(input.answers ?? {}, (opts ?? []).map((o) => o.id))
  if (Object.keys(answers).length === 0) throw new Error('どれか1つ以上に ○△× を付けてください')

  const memberId = await currentUserId()
  const now = new Date().toISOString()

  // 直す：答えた人の鍵が合うときだけ
  if (input.responseId && input.editToken) {
    if (!UUID_RE.test(input.responseId)) throw new Error('回答が見つかりません')
    const { data: updated, error } = await s
      .from('schedule_poll_responses')
      .update({ name, comment, answers, updated_at: now })
      .eq('id', input.responseId)
      .eq('poll_id', poll.id)
      .eq('edit_token_hash', hashToken(input.editToken))
      .select('id')
    if (error) throw new Error(`保存に失敗しました: ${error.message}`)
    if (updated && updated.length > 0) {
      await touch(poll.id)
      return { responseId: input.responseId, editToken: input.editToken }
    }
    // 鍵が合わない（作った人に消された・別の端末）→ 新しい回答として受け付ける
  }

  const { count } = await s.from('schedule_poll_responses').select('id', { count: 'exact', head: true }).eq('poll_id', poll.id)
  if ((count ?? 0) >= CHOUSEI_LIMITS.responses) throw new Error(`この調整に答えられるのは${CHOUSEI_LIMITS.responses}人までです`)

  const editToken = randomBytes(24).toString('base64url')
  const { data: row, error } = await s
    .from('schedule_poll_responses')
    .insert({ poll_id: poll.id, name, comment, answers, edit_token_hash: hashToken(editToken), member_id: memberId })
    .select('id')
    .single()
  if (error || !row) throw new Error(`保存に失敗しました: ${error?.message ?? ''}`)
  await touch(poll.id)
  return { responseId: row.id, editToken }
}

/** 自分の回答を消す（答えた人の鍵）。作った人は鍵なしで誰の回答でも消せる（いたずらの片付け） */
export async function deleteResponse(input: { pollId: string; responseId: string; editToken?: string }) {
  if (!UUID_RE.test(input.pollId) || !UUID_RE.test(input.responseId)) throw new Error('回答が見つかりません')
  const s = db()
  let q = s.from('schedule_poll_responses').delete().eq('id', input.responseId).eq('poll_id', input.pollId)
  if (input.editToken) {
    q = q.eq('edit_token_hash', hashToken(input.editToken))
  } else {
    await requireOwner(input.pollId)
  }
  const { error } = await q
  if (error) throw new Error(`消せませんでした: ${error.message}`)
  await touch(input.pollId)
}

// ───────── 作った人だけ ─────────

export async function updatePollText(input: { pollId: string; title: string; description?: string }) {
  await requireOwner(input.pollId)
  const title = cleanText(input.title, CHOUSEI_LIMITS.title, { required: true })
  if (!title) throw new Error(`題は1〜${CHOUSEI_LIMITS.title}字で入れてください`)
  const description = cleanText(input.description, CHOUSEI_LIMITS.description)
  if (description === undefined) throw new Error(`説明は${CHOUSEI_LIMITS.description}字までです`)
  const { error } = await db().from('schedule_polls').update({ title, description }).eq('id', input.pollId)
  if (error) throw new Error(`保存に失敗しました: ${error.message}`)
  await touch(input.pollId)
  revalidatePath('/chousei')
}

export async function addOptions(input: { pollId: string; optionsText: string }) {
  await requireOwner(input.pollId)
  const s = db()
  const { data: existing } = await s.from('schedule_poll_options').select('label, sort').eq('poll_id', input.pollId)
  const have = new Set((existing ?? []).map((o) => o.label))
  const labels = parseOptionLines(input.optionsText).filter((l) => !have.has(l))
  if (labels.length === 0) throw new Error('足す候補がありません（同じ候補はすでにあります）')
  const err = optionsError([...(existing ?? []).map((o) => o.label), ...labels])
  if (err) throw new Error(err)
  const start = Math.max(-1, ...(existing ?? []).map((o) => o.sort)) + 1
  const { error } = await s.from('schedule_poll_options').insert(labels.map((label, i) => ({ poll_id: input.pollId, label, sort: start + i })))
  if (error) throw new Error(`保存に失敗しました: ${error.message}`)
  await touch(input.pollId)
}

export async function removeOption(input: { pollId: string; optionId: string }) {
  await requireOwner(input.pollId)
  if (!UUID_RE.test(input.optionId)) throw new Error('候補が見つかりません')
  const s = db()
  const { count } = await s.from('schedule_poll_options').select('id', { count: 'exact', head: true }).eq('poll_id', input.pollId)
  if ((count ?? 0) <= 1) throw new Error('候補を全部は消せません（1つは残してください）')
  const { error } = await s.from('schedule_poll_options').delete().eq('id', input.optionId).eq('poll_id', input.pollId)
  if (error) throw new Error(`消せませんでした: ${error.message}`)
  await touch(input.pollId)
}

export async function setClosed(input: { pollId: string; closed: boolean }) {
  await requireOwner(input.pollId)
  const { error } = await db()
    .from('schedule_polls')
    .update({ closed_at: input.closed ? new Date().toISOString() : null })
    .eq('id', input.pollId)
  if (error) throw new Error(`保存に失敗しました: ${error.message}`)
  await touch(input.pollId)
  revalidatePath('/chousei')
}

export async function setDecided(input: { pollId: string; optionId: string | null }) {
  await requireOwner(input.pollId)
  const s = db()
  if (input.optionId) {
    if (!UUID_RE.test(input.optionId)) throw new Error('候補が見つかりません')
    const { data: o } = await s.from('schedule_poll_options').select('id').eq('id', input.optionId).eq('poll_id', input.pollId).maybeSingle()
    if (!o) throw new Error('候補が見つかりません')
  }
  const { error } = await s.from('schedule_polls').update({ decided_option_id: input.optionId }).eq('id', input.pollId)
  if (error) throw new Error(`保存に失敗しました: ${error.message}`)
  await touch(input.pollId)
  revalidatePath('/chousei')
}

export async function deletePoll(input: { pollId: string }) {
  await requireOwner(input.pollId)
  const { error } = await db().from('schedule_polls').delete().eq('id', input.pollId)
  if (error) throw new Error(`消せませんでした: ${error.message}`)
  revalidatePath('/chousei')
}
