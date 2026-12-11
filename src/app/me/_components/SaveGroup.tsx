'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StickySaveBar, saveButtonClass, useLeaveGuard } from '@/components/StickySaveBar'

/**
 * マイページの通知の欄（災害情報・住んでいる町・イベント登録の確認・お知らせの届け方）を、
 * 画面の下の「保存する」でまとめて保存する（2026-12-12 事業主決定A）。
 * - それまでは押した時点で保存していたが、保存ボタンが無いと保存の仕方が分からない（事業主「それはわからないですよ…」）
 * - 各欄は useSaveSection で「未保存の変更があるか」と「保存のしかた」を届ける。保存は欄ごとに今までのサーバー処理を使う
 */

export type SaveResult = { ok: boolean; message: string }

type Ctx = {
  setDirty: (id: string, dirty: boolean) => void
  setSaver: (id: string, save: (() => Promise<SaveResult>) | null) => void
}

// 登録の関数は変わらないので、保存中かどうかは別にして渡す（登録がやり直しにならないように）
const SaveGroupContext = createContext<Ctx | null>(null)
const SavingContext = createContext(false)

export function SaveGroup({ children }: { children: ReactNode }) {
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({})
  const savers = useRef(new Map<string, () => Promise<SaveResult>>())
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const setDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyMap((m) => (m[id] === dirty ? m : { ...m, [id]: dirty }))
    if (dirty) setMessage(null)
  }, [])
  const setSaver = useCallback((id: string, save: (() => Promise<SaveResult>) | null) => {
    if (save) savers.current.set(id, save)
    else savers.current.delete(id)
  }, [])

  const ctx = useMemo(() => ({ setDirty, setSaver }), [setDirty, setSaver])

  const dirtyIds = Object.keys(dirtyMap).filter((id) => dirtyMap[id])
  const dirty = dirtyIds.length > 0
  useLeaveGuard(dirty)

  async function saveAll() {
    if (saving || !dirty) return
    setSaving(true)
    setMessage(null)
    const failures: string[] = []
    for (const id of dirtyIds) {
      const save = savers.current.get(id)
      if (!save) continue
      try {
        const r = await save()
        if (!r.ok) failures.push(r.message)
      } catch {
        failures.push('保存できませんでした。通信の状態を確かめて、もう一度押してください')
      }
    }
    setSaving(false)
    setMessage(failures.length === 0 ? { ok: true, text: '保存しました' } : { ok: false, text: failures[0] })
  }

  return (
    <SaveGroupContext.Provider value={ctx}>
      <SavingContext.Provider value={saving}>{children}</SavingContext.Provider>
      <StickySaveBar spacer={false} dirty={dirty} saving={saving} message={message} hint="通知の設定を変えたら、右の「保存する」を押してください">
        <button type="button" onClick={saveAll} disabled={saving || !dirty} className={saveButtonClass(dirty && !saving)}>
          保存する
        </button>
      </StickySaveBar>
    </SaveGroupContext.Provider>
  )
}

/**
 * 欄を帯につなぐ。dirty が true のあいだ帯に「未保存」が出て、帯の「保存する」で save が呼ばれる。
 * save は保存できたら欄の「保存済みの値」を新しい値に置き換えること（そうすると dirty が false に戻る）。
 */
export function useSaveSection(id: string, dirty: boolean, save: () => Promise<SaveResult>): { saving: boolean } {
  const ctx = useContext(SaveGroupContext)
  const saving = useContext(SavingContext)
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  useEffect(() => {
    ctx?.setDirty(id, dirty)
  }, [ctx, id, dirty])
  useEffect(() => {
    ctx?.setSaver(id, () => saveRef.current())
    return () => {
      ctx?.setSaver(id, null)
      ctx?.setDirty(id, false)
    }
  }, [ctx, id])
  return { saving }
}

/** 欄の中に出す「この欄はまだ保存していません」の一言 */
export function UnsavedNote({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
      まだ保存していません。画面の下の「保存する」を押してください
    </p>
  )
}
