'use client'

// 登録ボタン：押したら「登録中…」にして押せなくする。
// 回数の多い催し（例：17日×3回＝51件）は登録に20秒ほどかかり、止まったと思って
// もう一度押すと二重に登録されていた（2026-12-21 紙ヒコーキ教室で102件）。
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'

export function SubmitButton() {
  const { pending } = useFormStatus()
  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="submit" disabled={pending} aria-busy={pending}>
        {pending ? '登録中…' : '登録'}
      </Button>
      {pending && (
        <p className="text-xs text-slate-500" role="status">
          回数が多いと数十秒かかります。このままお待ちください
        </p>
      )}
    </div>
  )
}
