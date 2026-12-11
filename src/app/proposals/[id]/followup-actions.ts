'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import {
  DEPARTMENT_MAX,
  NOTE_MAX,
  followupVisible,
  isStageAllowed,
  todayJst,
} from '@/lib/proposal-followups'

type Result = { ok: true } | { ok: false; error: string }

/** 運営（committee / super）か。RLS と同じ is_committee_or_super() をサーバー側で確かめる */
async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'ログインしてください' } as const
  const { data: ok } = await supabase.rpc('is_committee_or_super')
  if (!ok) return { ok: false, error: '運営の権限が必要です' } as const
  return { ok: true, supabase, user } as const
}

/** 提案の「その後」に経過を1件追加する（運営だけ） */
export async function addFollowup(input: {
  proposalId: string
  stage: string
  happenedOn: string
  department: string
  note: string
}): Promise<Result> {
  const auth = await requireAdmin()
  if (!auth.ok) return { ok: false, error: auth.error }
  const { supabase, user } = auth

  const { data: proposal } = await supabase
    .from('proposals')
    .select('id, status, binding_type')
    .eq('id', input.proposalId)
    .maybeSingle()
  if (!proposal) return { ok: false, error: '提案が見つかりません' }
  if (!followupVisible(proposal.status)) {
    return { ok: false, error: '「その後」を記録できるのは、投票が終わった提案だけです' }
  }
  if (!isStageAllowed(proposal.binding_type, input.stage)) {
    return { ok: false, error: 'この提案では選べない段階です' }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.happenedOn) || Number.isNaN(Date.parse(input.happenedOn))) {
    return { ok: false, error: '日付を選んでください' }
  }
  if (input.happenedOn > todayJst()) {
    return { ok: false, error: '未来の日付は記録できません' }
  }

  const note = input.note.trim()
  if (note.length > NOTE_MAX) return { ok: false, error: `メモは${NOTE_MAX}字以内にしてください` }
  if (input.stage === 'note' && note.length === 0) {
    return { ok: false, error: '経過メモの内容を入力してください' }
  }

  // 届けた先の課は、行政に渡すもの（external）だけ
  const department = proposal.binding_type === 'external' ? input.department.trim() : ''
  if (department.length > DEPARTMENT_MAX) {
    return { ok: false, error: `届けた先は${DEPARTMENT_MAX}字以内にしてください` }
  }

  const { error } = await supabase.from('proposal_followups').insert({
    proposal_id: proposal.id,
    stage: input.stage,
    note: note || null,
    department: department || null,
    happened_on: input.happenedOn,
    created_by: user.id,
  })
  if (error) return { ok: false, error: `記録に失敗しました: ${error.message}` }

  revalidatePath(`/proposals/${proposal.id}`)
  revalidatePath('/proposals')
  return { ok: true }
}

/** 経過を1件消す（運営だけ） */
export async function deleteFollowup(followupId: string): Promise<Result> {
  const auth = await requireAdmin()
  if (!auth.ok) return { ok: false, error: auth.error }
  const { supabase } = auth

  const { data, error } = await supabase
    .from('proposal_followups')
    .delete()
    .eq('id', followupId)
    .select('proposal_id')
  if (error) return { ok: false, error: `削除に失敗しました: ${error.message}` }
  if (!data || data.length === 0) return { ok: false, error: '記録が見つかりません' }

  revalidatePath(`/proposals/${data[0].proposal_id}`)
  revalidatePath('/proposals')
  return { ok: true }
}
