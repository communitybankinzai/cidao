/**
 * 引き継ぎの番号の見せ方・入力のそろえ方（画面でも使うので node:crypto を読まない。仕組みは login-handoff.ts）
 */

/** 入力を数字6けたにそろえる（全角数字・空白・ハイフンを許す）。だめなら null */
export function normalizeHandoffCode(input: string): string | null {
  const half = input.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  const digits = half.replace(/[\s\-ー－]/g, '')
  return /^\d{6}$/.test(digits) ? digits : null
}

/** 「123 456」のように3けたずつ区切って見せる */
export function formatHandoffCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`
}
