// weather - Open-Meteo 7-day forecast with campus coords
// - maps WMO codes, apparent temps, hourly rain windows, UV, storm flag, 5s timeout
import defaults from '@conf/defaults.json' with { type: 'json' }

export interface WeatherDay {
	date: string // YYYY-MM-DD in campus timezone
	condition: string
	emoji: string
	tempMin: number
	tempMax: number
	apparentMin: number
	apparentMax: number
	rainProb: number
	rainSumMm: number
	uvMax: number
	storm: boolean
}

export interface WeatherWindow {
	label: 'manhã' | 'tarde' | 'noite'
	startHour: number // 6, 12, 18
	endHour: number // 12, 18, 24
	rainProb: number // max in window
	rainMm: number // sum in window
}

export interface WeatherReport {
	today: WeatherDay
	days: WeatherDay[] // exactly 7 when the API returns 7 days; days[0] === today
	windows: WeatherWindow[] // 3 entries for today
	tip: string
	formattedLine: string // keep for compatibility; use apparent temperature
}

const WMO_MAP: Record<number, { text: string; emoji: string }> = {
	0: { text: 'Céu limpo / Ensolarado', emoji: '☀️' },
	1: { text: 'Predomínio de sol', emoji: '🌤️' },
	2: { text: 'Parcialmente nublado', emoji: '⛅' },
	3: { text: 'Nublado', emoji: '☁️' },
	45: { text: 'Nevoeiro', emoji: '🌫️' },
	48: { text: 'Nevoeiro com geada', emoji: '🌫️' },
	51: { text: 'Garoa leve', emoji: '🌦️' },
	53: { text: 'Garoa moderada', emoji: '🌦️' },
	55: { text: 'Garoa densa', emoji: '🌧️' },
	56: { text: 'Garoa gélida', emoji: '🌧️' },
	57: { text: 'Garoa gélida densa', emoji: '🌧️' },
	61: { text: 'Chuva leve', emoji: '🌦️' },
	63: { text: 'Chuva moderada', emoji: '🌧️' },
	65: { text: 'Chuva forte', emoji: '🌧️' },
	66: { text: 'Chuva congelante leve', emoji: '🌧️' },
	67: { text: 'Chuva congelante forte', emoji: '🌧️' },
	71: { text: 'Neve leve', emoji: '🌨️' },
	73: { text: 'Neve moderada', emoji: '🌨️' },
	75: { text: 'Neve forte', emoji: '🌨️' },
	77: { text: 'Granizo miúdo', emoji: '🌨️' },
	80: { text: 'Pancadas de chuva leve', emoji: '🌦️' },
	81: { text: 'Pancadas de chuva', emoji: '🌧️' },
	82: { text: 'Pancadas de chuva violenta', emoji: '⛈️' },
	85: { text: 'Pancadas de neve leve', emoji: '🌨️' },
	86: { text: 'Pancadas de neve forte', emoji: '🌨️' },
	95: { text: 'Tempestade / Trovoadas', emoji: '⛈️' },
	96: { text: 'Tempestade com granizo leve', emoji: '⛈️' },
	99: { text: 'Tempestade com granizo forte', emoji: '⛈️' },
}

const WMO_FALLBACK = { text: 'Tempo aberto', emoji: '🌤️' }

// Rain windows for today; 'noite' runs to hour 24. Never labeled 'almoço'.
const WINDOW_DEFS: { label: WeatherWindow['label']; startHour: number; endHour: number }[] = [
	{ label: 'manhã', startHour: 6, endHour: 12 },
	{ label: 'tarde', startHour: 12, endHour: 18 },
	{ label: 'noite', startHour: 18, endHour: 24 },
]

const STORM_CODE_MIN = 95

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null
}

function num(v: unknown, fallback = 0): number {
	return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function numAt(arr: unknown, i: number, fallback = 0): number {
	return Array.isArray(arr) ? num(arr[i], fallback) : fallback
}

function round1(n: number): number {
	return Math.round(n * 10) / 10
}

function wmo(code: number): { text: string; emoji: string } {
	return WMO_MAP[code] ?? WMO_FALLBACK
}

interface HourlyPoint {
	date: string
	hour: number
	prob: number
	mm: number
}

function hourlyPoints(hourly: unknown): HourlyPoint[] {
	if (!isRecord(hourly) || !Array.isArray(hourly.time)) return []
	const probs = Array.isArray(hourly.precipitation_probability)
		? hourly.precipitation_probability
		: []
	const precs = Array.isArray(hourly.precipitation) ? hourly.precipitation : []
	const out: HourlyPoint[] = []
	for (let i = 0; i < hourly.time.length; i++) {
		const t = hourly.time[i]
		if (typeof t !== 'string' || t.length < 13) continue
		const hour = Number.parseInt(t.slice(11, 13), 10)
		if (!Number.isFinite(hour)) continue
		out.push({ date: t.slice(0, 10), hour, prob: num(probs[i], 0), mm: num(precs[i], 0) })
	}
	return out
}

function buildWindows(points: HourlyPoint[], date: string): WeatherWindow[] {
	return WINDOW_DEFS.map((def) => {
		const inWindow = points.filter(
			(p) => p.date === date && p.hour >= def.startHour && p.hour < def.endHour,
		)
		const rainProb = inWindow.reduce((max, p) => Math.max(max, p.prob), 0)
		const rainMm = inWindow.reduce((sum, p) => sum + p.mm, 0)
		return {
			label: def.label,
			startHour: def.startHour,
			endHour: def.endHour,
			rainProb: Math.round(rainProb),
			rainMm: round1(rainMm),
		}
	})
}

function buildDays(daily: Record<string, unknown>): WeatherDay[] | null {
	const codes = Array.isArray(daily.weather_code) ? daily.weather_code : []
	if (codes.length === 0) return null
	const times = Array.isArray(daily.time) ? daily.time : []
	const days: WeatherDay[] = []
	for (let i = 0; i < codes.length; i++) {
		const code = num(codes[i], -1)
		const tempMin = Math.round(numAt(daily.temperature_2m_min, i))
		const tempMax = Math.round(numAt(daily.temperature_2m_max, i))
		const { text, emoji } = wmo(code)
		const date = typeof times[i] === 'string' ? (times[i] as string) : ''
		days.push({
			date,
			condition: text,
			emoji,
			tempMin,
			tempMax,
			apparentMin: Math.round(numAt(daily.apparent_temperature_min, i, tempMin)),
			apparentMax: Math.round(numAt(daily.apparent_temperature_max, i, tempMax)),
			rainProb: Math.round(numAt(daily.precipitation_probability_max, i)),
			rainSumMm: numAt(daily.precipitation_sum, i),
			uvMax: Math.round(numAt(daily.uv_index_max, i)),
			storm: code >= STORM_CODE_MIN,
		})
	}
	return days
}

// Smart compact tip (pt-BR)
function computeTip(today: WeatherDay): string {
	if (today.rainProb >= 40 || today.rainSumMm >= 2) {
		return 'Leve guarda-chuva! ☂️'
	}
	if (today.apparentMax >= 32 || today.tempMax >= 32) {
		return 'Muito calor, hidrate-se! 💧'
	}
	if (today.tempMin <= 16) {
		return 'Manhã/noite fresca! 🧥'
	}
	return ''
}

// Pure parser for an Open-Meteo forecast payload; returns null on unusable shapes.
export function parseWeatherForecast(data: unknown): WeatherReport | null {
	if (!isRecord(data)) return null
	const daily = data.daily
	if (!isRecord(daily)) return null
	const days = buildDays(daily)
	if (!days) return null

	const today = days[0]
	const windows = buildWindows(hourlyPoints(data.hourly), today.date)
	const tip = computeTip(today)

	let formattedLine =
		`${today.emoji} *Clima no campus:* ${today.condition}, ${today.apparentMin}-${today.apparentMax}°C • ${today.rainProb}% chuva`
	if (tip) {
		formattedLine += ` (${tip})`
	}

	return { today, days, windows, tip, formattedLine }
}

export async function fetchWeatherForecast(
	customLat?: number,
	customLon?: number,
): Promise<WeatherReport | null> {
	try {
		const lat = customLat ??
			(Deno.env.get('CAMPUS_LAT')
				? parseFloat(Deno.env.get('CAMPUS_LAT')!)
				: defaults.campus?.lat ?? -18.6758348)
		const lon = customLon ??
			(Deno.env.get('CAMPUS_LONG')
				? parseFloat(Deno.env.get('CAMPUS_LONG')!)
				: defaults.campus?.long ?? -39.8623881)
		const timezone = Deno.env.get('TZ') ??
			'America/Sao_Paulo'

		const url =
			`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_probability_max,precipitation_sum,uv_index_max&hourly=precipitation_probability,precipitation&timezone=${
				encodeURIComponent(timezone)
			}&forecast_days=7`

		const res = await fetch(url, { signal: AbortSignal.timeout(5_000) })
		if (!res.ok) {
			if (typeof print === 'function') {
				print('WEATHER', `Open-Meteo returned status ${res.status}`, 'yellow')
			}
			return null
		}

		const data = await res.json()
		return parseWeatherForecast(data)
	} catch (e: any) {
		if (typeof print === 'function') {
			print('WEATHER', 'Failed to fetch weather forecast', e?.message || e, 'red')
		}
		return null
	}
}

function windowFor(
	windows: WeatherWindow[],
	label: WeatherWindow['label'],
): WeatherWindow | undefined {
	return windows.find((w) => w.label === label)
}

function weekdayUtc(date: string): number {
	const d = new Date(date + 'T00:00:00Z')
	return Number.isNaN(d.getTime()) ? -1 : d.getUTCDay()
}

function dayRange(day: WeatherDay): string {
	return `${day.tempMin}-${day.tempMax}°C`
}

// pt-BR lines for the bulletin; [] when there is no report.
export function formatWeatherBlock(report: WeatherReport | null): string[] {
	if (!report) return []
	const { today, days, windows } = report
	const lines: string[] = []

	if (today.storm) {
		lines.push('⛈️ *ALERTA DE TEMPESTADE*')
		lines.push(
			'   • Tempestade prevista para hoje, evite áreas abertas e proteja seus pertences.',
		)
	}

	lines.push(`${today.emoji} *Clima no campus:* ${today.condition}`)
	lines.push(`   • Sensação ${today.apparentMin}-${today.apparentMax}°C`)

	const manha = windowFor(windows, 'manhã')
	const tarde = windowFor(windows, 'tarde')
	const noite = windowFor(windows, 'noite')
	lines.push(
		`   • Chuva: manhã ${manha?.rainProb ?? 0}% • tarde ${tarde?.rainProb ?? 0}% (${
			tarde?.rainMm ?? 0
		} mm) • noite ${noite?.rainProb ?? 0}%`,
	)

	const uv = `   • UV ${today.uvMax}` + (today.uvMax >= 11 ? ' (extremo)' : '')
	lines.push(uv)

	const tomorrow = days[1]
	if (tomorrow) {
		lines.push(
			`   • Amanhã: sensação ${tomorrow.apparentMin}-${tomorrow.apparentMax}°C, chuva ${tomorrow.rainProb}%`,
		)
	}

	const parts: string[] = []
	const sab = days.find((d) => weekdayUtc(d.date) === 6)
	const dom = days.find((d) => weekdayUtc(d.date) === 0)
	if (sab) parts.push(`sáb ${dayRange(sab)}/${sab.rainProb}%`)
	if (dom) parts.push(`dom ${dayRange(dom)}/${dom.rainProb}%`)
	if (parts.length > 0) {
		lines.push(`   • Fim de semana: ${parts.join(' • ')}`)
	}

	return lines
}
