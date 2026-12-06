'use client'

// 印西のてんき（2026-12-06）。Open-Meteo（無料・鍵不要・CC BY 4.0）を開いた端末から直接読む。サーバーの処理は使わない。
// 出すのは「いま」「この先12時間の雨の確率」「7日間」だけにして、画面をすっきりさせる。
import { useEffect, useState } from 'react'

const API =
  'https://api.open-meteo.com/v1/forecast?latitude=35.8323&longitude=140.1458' +
  '&current=temperature_2m,weather_code,wind_speed_10m,precipitation' +
  '&hourly=precipitation_probability,weather_code,temperature_2m' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
  '&timezone=Asia%2FTokyo&forecast_days=7&wind_speed_unit=ms'

type Forecast = {
  current: { time: string; temperature_2m: number; weather_code: number; wind_speed_10m: number; precipitation: number }
  hourly: { time: string[]; precipitation_probability: (number | null)[]; weather_code: number[]; temperature_2m: number[] }
  daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] }
}

// WMO の天気コード → 絵と言葉
export function weatherOf(code: number): { icon: string; text: string } {
  if (code === 0) return { icon: '☀️', text: '晴れ' }
  if (code <= 2) return { icon: '🌤️', text: '晴れ時々くもり' }
  if (code === 3) return { icon: '☁️', text: 'くもり' }
  if (code <= 48) return { icon: '🌫️', text: '霧' }
  if (code <= 57) return { icon: '🌦️', text: '霧雨' }
  if (code <= 67) return { icon: '🌧️', text: '雨' }
  if (code <= 77) return { icon: '🌨️', text: '雪' }
  if (code <= 82) return { icon: '🌧️', text: 'にわか雨' }
  if (code <= 86) return { icon: '🌨️', text: 'にわか雪' }
  return { icon: '⛈️', text: '雷雨' }
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土']

function dayLabel(date: string, i: number): string {
  if (i === 0) return '今日'
  if (i === 1) return '明日'
  const d = new Date(`${date}T00:00:00+09:00`)
  return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`
}

export function TenkiView() {
  const [data, setData] = useState<Forecast | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(API)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Forecast) => {
        if (!cancelled) setData(j)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        天気を読み込めませんでした。少し待ってから開き直すか、
        <a href="https://www.jma.go.jp/bosai/forecast/#area_type=offices&area_code=120000" target="_blank" rel="noopener noreferrer" className="underline">
          気象庁の天気予報（千葉県）
        </a>
        を見てください。
      </p>
    )
  }
  if (!data) return <p className="text-sm text-slate-500">読み込み中…</p>

  const now = weatherOf(data.current.weather_code)
  // この先12時間（今の時刻の行から）
  const startIdx = Math.max(0, data.hourly.time.findIndex((t) => t >= data.current.time.slice(0, 13)))
  const hours = data.hourly.time.slice(startIdx, startIdx + 12).map((t, k) => ({
    hour: Number(t.slice(11, 13)),
    pop: data.hourly.precipitation_probability[startIdx + k] ?? 0,
    temp: data.hourly.temperature_2m[startIdx + k],
  }))
  const maxPop = Math.max(0, ...hours.map((h) => h.pop))

  return (
    <div className="space-y-4">
      <section aria-label="いまの天気" className="flex items-center gap-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950">
        <span aria-hidden className="text-5xl leading-none">
          {now.icon}
        </span>
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-300">いまの印西（市役所付近）</p>
          <p className="text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {Math.round(data.current.temperature_2m)}℃<span className="ml-2 text-base font-semibold">{now.text}</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">風 {data.current.wind_speed_10m.toFixed(1)} m/s</p>
        </div>
      </section>

      <section aria-labelledby="tenki-rain" className="space-y-2">
        <h2 id="tenki-rain" className="text-sm font-bold text-slate-900 dark:text-slate-50">
          この先12時間の雨の確率
          <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">{maxPop >= 50 ? '☔ かさがあると安心です' : maxPop >= 30 ? '折りたたみのかさがあると安心' : 'かさはいらなそうです'}</span>
        </h2>
        <ol className="grid grid-cols-12 items-end gap-0.5" aria-label="1時間ごとの雨の確率">
          {hours.map((h) => (
            <li key={h.hour} className="flex flex-col items-center gap-0.5">
              <span className="text-[10px] tabular-nums text-slate-500">{h.pop}%</span>
              <span className="flex h-16 w-full items-end overflow-hidden rounded-sm bg-slate-100 dark:bg-slate-800">
                <span className="w-full rounded-sm bg-sky-500" style={{ height: `${Math.max(2, h.pop)}%` }} />
              </span>
              <span className="text-[10px] tabular-nums text-slate-600 dark:text-slate-300">{h.hour}時</span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="tenki-week" className="space-y-2">
        <h2 id="tenki-week" className="text-sm font-bold text-slate-900 dark:text-slate-50">
          7日間
        </h2>
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-950">
          {data.daily.time.map((d, i) => {
            const w = weatherOf(data.daily.weather_code[i])
            return (
              <li key={d} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="w-20 shrink-0 font-semibold text-slate-800 dark:text-slate-100">{dayLabel(d, i)}</span>
                <span aria-hidden className="text-xl">
                  {w.icon}
                </span>
                <span className="flex-1 text-slate-600 dark:text-slate-300">{w.text}</span>
                <span className="tabular-nums">
                  <span className="text-rose-600 dark:text-rose-400">{Math.round(data.daily.temperature_2m_max[i])}°</span>
                  <span className="mx-0.5 text-slate-400">/</span>
                  <span className="text-sky-700 dark:text-sky-300">{Math.round(data.daily.temperature_2m_min[i])}°</span>
                </span>
                <span className="w-12 text-right text-xs tabular-nums text-slate-500">☂ {data.daily.precipitation_probability_max[i] ?? '-'}%</span>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
