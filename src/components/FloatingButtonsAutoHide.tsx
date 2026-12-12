'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

/**
 * 右上に浮いている丸いボタン（連絡・管理・通知ベル）を、下へ読み進めている間だけ引っ込める。
 *
 * ボタンは fixed で浮いているので、スクロールすると本文の文字がボタンの下を通り、読めなくなる
 * （施設マップの「きょうのひとこと」・2026-12-12 事業主指摘）。
 * 下へ動かしたら隠し、少しでも上へ戻したとき・ページの一番上付近では出す。
 * 見た目は globals.css の .float-top-btn と html[data-float-top='hidden']。
 */
const TOP_ZONE = 64 // これより上（ページの先頭付近）では常に出す
const MIN_DELTA = 6 // 指のわずかな揺れでは切り替えない

export function FloatingButtonsAutoHide() {
  const pathname = usePathname()

  useEffect(() => {
    const root = document.documentElement
    let lastY = window.scrollY
    let ticking = false

    const update = () => {
      ticking = false
      const y = window.scrollY
      if (y <= TOP_ZONE) {
        delete root.dataset.floatTop
      } else if (y - lastY > MIN_DELTA) {
        root.dataset.floatTop = 'hidden'
      } else if (lastY - y > MIN_DELTA) {
        delete root.dataset.floatTop
      } else {
        return
      }
      lastY = y
    }
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(update)
    }

    // ページを移ったら出した状態から始める
    delete root.dataset.floatTop
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      delete root.dataset.floatTop
    }
  }, [pathname])

  return null
}
