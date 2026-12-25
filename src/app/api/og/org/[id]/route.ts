// GET /api/og/org/[id]
// 団体の SNS 紹介カード画像（JPEG・1080x1080・2026-12-25）。Instagram は画像が必須のため。
// 作り方は /api/og/proposal/[id] と同じ（satori → sharp）。
// 載せるのは団体名と紹介文だけ（連絡先・代表者名は載せない）。
// 非公開・運営が伏せた団体と、SNS での紹介を希望しない団体は 404。

import { NextResponse } from 'next/server'
import { createElement as h } from 'react'
import { createClient } from '@/lib/supabase/server'
import { orgCardIntro, shouldAnnounceOrg } from '@/lib/org-sns-share'

export const runtime = 'nodejs'

const BRAND_NAVY = '#1e3a5f'
const ACCENT = '#0f766e'
const SIZE = 1080

async function loadNotoSansJP(text: string): Promise<ArrayBuffer | null> {
  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@700&text=${encodeURIComponent(text)}`
    const css = await (await fetch(cssUrl)).text()
    const m = css.match(/src:\s*url\((https:[^)]+)\)\s*format\('(?:opentype|truetype)'\)/)
    if (!m) return null
    return await (await fetch(m[1])).arrayBuffer()
  } catch {
    return null
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await render(params)
  } catch (e) {
    const msg = e instanceof Error ? `${e.message}\n${e.stack}` : String(e)
    console.error('[og/org] failed:', msg)
    const debug = new URL(request.url).searchParams.get('debug') === '1'
    return NextResponse.json(
      { error: 'image generation failed', ...(debug ? { detail: msg.slice(0, 600) } : {}) },
      { status: 500 },
    )
  }
}

async function render(params: Promise<{ id: string }>) {
  const { id } = await params
  const supabase = await createClient()
  const { data: org } = await supabase
    .from('organizations')
    .select('name, description, public_flag, hidden_by_admin, sns_share')
    .eq('id', id)
    .maybeSingle()
  if (!org || org.public_flag !== true || org.hidden_by_admin === true || !shouldAnnounceOrg(org.sns_share as boolean | null)) {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }

  const rawName = String(org.name)
  const name = rawName.length > 48 ? `${rawName.slice(0, 47)}…` : rawName
  const intro = orgCardIntro(org.description as string | null)
  const heading = '印西の団体紹介'
  const footer = 'くわしくは CiDAO の「団体」へ'
  const brand = 'CiDAO - 印西の市民DAO'

  const fontData = await loadNotoSansJP([heading, name, intro, footer, brand].join(''))
  if (!fontData) return NextResponse.json({ error: 'font fetch failed' }, { status: 503 })

  const satori = (await import('satori')).default
  const sharp = (await import('sharp')).default

  const svg = await satori(
    h(
      'div',
      {
        style: {
          width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          backgroundColor: BRAND_NAVY, color: '#ffffff', padding: '72px', fontFamily: 'NotoSansJP',
        },
      },
      h(
        'div',
        { style: { display: 'flex' } },
        h('div', { style: { display: 'flex', fontSize: '38px', backgroundColor: ACCENT, borderRadius: '9999px', padding: '10px 36px' } }, heading),
      ),
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '40px' } },
        h(
          'div',
          { style: { display: 'flex', fontSize: name.length > 20 ? '62px' : '78px', fontWeight: 700, lineHeight: 1.3, wordBreak: 'break-word', color: '#f0c040' } },
          name,
        ),
        ...(intro
          ? [h('div', { style: { display: 'flex', fontSize: '38px', lineHeight: 1.6, wordBreak: 'break-word' } }, intro)]
          : []),
      ),
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '30px', opacity: 0.9 } },
        h('div', null, footer),
        h('div', { style: { fontSize: '26px' } }, brand),
      ),
    ),
    {
      width: SIZE,
      height: SIZE,
      fonts: [{ name: 'NotoSansJP', data: fontData, weight: 700 as const, style: 'normal' as const }],
    },
  )

  const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer()
  return new NextResponse(new Uint8Array(jpeg), {
    headers: {
      'Content-Type': 'image/jpeg',
      // 団体が紹介文を直したら早めに画像へ反映したいので、短めに持つ
      'Cache-Control': 'public, max-age=300, s-maxage=600',
    },
  })
}
