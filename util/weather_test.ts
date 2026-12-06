// weather_test - fixture tests for parseWeatherForecast and formatWeatherBlock
import { deepEqual, ok } from 'node:assert/strict'

function assertEquals(actual: unknown, expected: unknown): void {
	deepEqual(actual, expected)
}

function assert(cond: unknown): asserts cond {
	ok(cond)
}
import { formatWeatherBlock, parseWeatherForecast } from '@util/weather.ts'

const TODAY = '2026-12-07' // segunda-feira

function hourlyToday(): {
	time: string[]
	precipitation_probability: number[]
	precipitation: number[]
} {
	const time: string[] = []
	const precipitation_probability: number[] = []
	const precipitation: number[] = []
	for (let h = 0; h < 24; h++) {
		const hh = String(h).padStart(2, '0')
		time.push(`${TODAY}T${hh}:00`)
		const inManha = h >= 6 && h < 12
		const inTarde = h >= 12 && h < 18
		const inNoite = h >= 18 && h < 24
		precipitation_probability.push(inManha ? 10 : inTarde ? 80 : inNoite ? 20 : 0)
		precipitation.push(inManha ? 0.05 : inTarde ? 0.2 : 0)
	}
	return { time, precipitation_probability, precipitation }
}

// Open-Meteo-like payload, 7 days + hourly rain for today.
function fixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	const dates = Array.from({ length: 7 }, (_, i) => {
		const d = new Date(`${TODAY}T00:00:00Z`)
		d.setUTCDate(d.getUTCDate() + i)
		return d.toISOString().slice(0, 10)
	})
	return {
		latitude: -18.67,
		longitude: -39.86,
		timezone: 'America/Sao_Paulo',
		daily: {
			time: dates,
			weather_code: [61, 1, 2, 3, 0, 63, 0],
			temperature_2m_max: [27, 26, 25, 24, 23, 28, 26],
			temperature_2m_min: [18, 17, 16, 15, 14, 19, 18],
			apparent_temperature_max: [25, 24, 23, 22, 21, 27, 24],
			apparent_temperature_min: [17, 16, 15, 14, 13, 18, 16],
			precipitation_probability_max: [80, 30, 10, 0, 0, 10, 5],
			precipitation_sum: [1.5, 0.2, 0, 0, 0, 0.1, 0],
			uv_index_max: [9, 8, 7, 6, 10, 11, 8],
		},
		hourly: hourlyToday(),
		...overrides,
	}
}

Deno.test('parseWeatherForecast rejects unusable shapes', () => {
	assertEquals(parseWeatherForecast(null), null)
	assertEquals(parseWeatherForecast(undefined), null)
	assertEquals(parseWeatherForecast(42), null)
	assertEquals(parseWeatherForecast('x'), null)
	assertEquals(parseWeatherForecast({}), null)
	assertEquals(parseWeatherForecast({ daily: {} }), null)
	assertEquals(parseWeatherForecast({ daily: { weather_code: [] } }), null)
	assertEquals(parseWeatherForecast({ daily: { weather_code: 'nope' } }), null)
})

Deno.test('parseWeatherForecast builds 7 days with days[0] === today', () => {
	const report = parseWeatherForecast(fixture())
	assert(report !== null)
	assertEquals(report.days.length, 7)
	assertEquals(report.today, report.days[0])
	assert(report.days[0] === report.today)
	assertEquals(report.today.date, TODAY)
})

Deno.test('daily fields map correctly', () => {
	const report = parseWeatherForecast(fixture())
	assert(report !== null)
	const today = report.today
	assertEquals(today.condition, 'Chuva leve')
	assertEquals(today.emoji, '🌦️')
	assertEquals(today.tempMin, 18)
	assertEquals(today.tempMax, 27)
	assertEquals(today.apparentMin, 17)
	assertEquals(today.apparentMax, 25)
	assertEquals(today.rainProb, 80)
	assertEquals(today.rainSumMm, 1.5)
	assertEquals(today.uvMax, 9)
	assertEquals(today.storm, false)
	assertEquals(report.days[1].date, '2026-12-08')
})

Deno.test('apparent temperature falls back to real temperature when missing', () => {
	const data = fixture()
	const daily = data.daily as Record<string, unknown>
	delete daily.apparent_temperature_max
	delete daily.apparent_temperature_min
	const report = parseWeatherForecast(data)
	assert(report !== null)
	assertEquals(report.today.apparentMin, report.today.tempMin)
	assertEquals(report.today.apparentMax, report.today.tempMax)
})

Deno.test('WMO map: known codes, storm >= 95, unknown fallback', () => {
	const stormData = fixture()
	const stormDaily = stormData.daily as Record<string, unknown>
	stormDaily.weather_code = [95, 1, 1, 1, 1, 1, 1]
	const storm = parseWeatherForecast(stormData)
	assert(storm !== null)
	assertEquals(storm.today.storm, true)
	assertEquals(storm.today.condition, 'Tempestade / Trovoadas')
	assertEquals(storm.today.emoji, '⛈️')

	const hailData = fixture()
	const hailDaily = hailData.daily as Record<string, unknown>
	hailDaily.weather_code = [99, 1, 1, 1, 1, 1, 1]
	const hail = parseWeatherForecast(hailData)
	assert(hail !== null)
	assertEquals(hail.today.storm, true)

	// code 82 uses ⛈️ emoji but is NOT a storm (code < 95)
	const violentData = fixture()
	const violentDaily = violentData.daily as Record<string, unknown>
	violentDaily.weather_code = [82, 1, 1, 1, 1, 1, 1]
	const violent = parseWeatherForecast(violentData)
	assert(violent !== null)
	assertEquals(violent.today.storm, false)
	assertEquals(violent.today.emoji, '⛈️')

	const unknownData = fixture()
	const unknownDaily = unknownData.daily as Record<string, unknown>
	unknownDaily.weather_code = [4, 1, 1, 1, 1, 1, 1]
	const unknown = parseWeatherForecast(unknownData)
	assert(unknown !== null)
	assertEquals(unknown.today.condition, 'Tempo aberto')
	assertEquals(unknown.today.emoji, '🌤️')
	assertEquals(unknown.today.storm, false)
})

Deno.test('three rain windows for today: manhã 6-12, tarde 12-18, noite 18-24', () => {
	const report = parseWeatherForecast(fixture())
	assert(report !== null)
	assertEquals(report.windows.length, 3)
	const [manha, tarde, noite] = report.windows
	assertEquals(manha.label, 'manhã')
	assertEquals(manha.startHour, 6)
	assertEquals(manha.endHour, 12)
	assertEquals(manha.rainProb, 10)
	assertEquals(manha.rainMm, 0.3)
	assertEquals(tarde.label, 'tarde')
	assertEquals(tarde.startHour, 12)
	assertEquals(tarde.endHour, 18)
	assertEquals(tarde.rainProb, 80)
	assertEquals(tarde.rainMm, 1.2)
	assertEquals(noite.label, 'noite')
	assertEquals(noite.startHour, 18)
	assertEquals(noite.endHour, 24)
	assertEquals(noite.rainProb, 20)
	assertEquals(noite.rainMm, 0)
})

Deno.test('windows ignore other days and default to zero without hourly data', () => {
	const hourly = hourlyToday()
	// hours outside today must not leak in
	hourly.time.push('2026-12-08T07:00')
	hourly.precipitation_probability.push(100)
	hourly.precipitation.push(50)
	const report = parseWeatherForecast(fixture({ hourly }))
	assert(report !== null)
	assertEquals(report.windows[0].rainProb, 10)
	assertEquals(report.windows[0].rainMm, 0.3)

	const noHourly = parseWeatherForecast(fixture({ hourly: undefined }))
	assert(noHourly !== null)
	assertEquals(noHourly.windows.length, 3)
	for (const w of noHourly.windows) {
		assertEquals(w.rainProb, 0)
		assertEquals(w.rainMm, 0)
	}
})

Deno.test('tip logic pt-BR', () => {
	const rainy = parseWeatherForecast(fixture())
	assert(rainy !== null)
	assertEquals(rainy.tip, 'Leve guarda-chuva! ☂️')

	const hotData = fixture()
	const hotDaily = hotData.daily as Record<string, unknown>
	hotDaily.weather_code = [0, 0, 0, 0, 0, 0, 0]
	hotDaily.precipitation_probability_max = [0, 0, 0, 0, 0, 0, 0]
	hotDaily.precipitation_sum = [0, 0, 0, 0, 0, 0, 0]
	hotDaily.temperature_2m_max = [33, 30, 30, 30, 30, 30, 30]
	hotDaily.apparent_temperature_max = [34, 30, 30, 30, 30, 30, 30]
	const hot = parseWeatherForecast(hotData)
	assert(hot !== null)
	assertEquals(hot.tip, 'Muito calor, hidrate-se! 💧')

	const coolData = fixture()
	const coolDaily = coolData.daily as Record<string, unknown>
	coolDaily.weather_code = [0, 0, 0, 0, 0, 0, 0]
	coolDaily.precipitation_probability_max = [0, 0, 0, 0, 0, 0, 0]
	coolDaily.precipitation_sum = [0, 0, 0, 0, 0, 0, 0]
	coolDaily.temperature_2m_min = [15, 15, 15, 15, 15, 15, 15]
	coolDaily.temperature_2m_max = [24, 24, 24, 24, 24, 24, 24]
	coolDaily.apparent_temperature_min = [14, 14, 14, 14, 14, 14, 14]
	coolDaily.apparent_temperature_max = [23, 23, 23, 23, 23, 23, 23]
	const cool = parseWeatherForecast(coolData)
	assert(cool !== null)
	assertEquals(cool.tip, 'Manhã/noite fresca! 🧥')
})

Deno.test('formattedLine keeps compatibility and uses apparent temperature', () => {
	const report = parseWeatherForecast(fixture())
	assert(report !== null)
	// apparent 17-25 differs from real 18-27; apparent wins
	assertEquals(
		report.formattedLine,
		'🌦️ *Clima no campus:* Chuva leve, 17-25°C • 80% chuva (Leve guarda-chuva! ☂️)',
	)
})

Deno.test('formatWeatherBlock returns [] for null', () => {
	assertEquals(formatWeatherBlock(null), [])
})

Deno.test('formatWeatherBlock exact pt-BR lines', () => {
	const report = parseWeatherForecast(fixture())
	assert(report !== null)
	const lines = formatWeatherBlock(report)
	assertEquals(lines, [
		'🌦️ *Clima no campus:* Chuva leve',
		'   • Sensação 17-25°C',
		'   • Chuva: manhã 10% • tarde 80% (1.2 mm) • noite 20%',
		'   • UV 9',
		'   • Amanhã: sensação 16-24°C, chuva 30%',
		'   • Fim de semana: sáb 19-28°C/10% • dom 18-26°C/5%',
	])
	assert(!lines.join('\n').includes('almoço'))
	assert(!lines.join('\n').includes('Amanhã: sensação 17')) // tomorrow uses its own day
})

Deno.test('formatWeatherBlock: storm prepends alert + caution', () => {
	const data = fixture()
	const stormDaily = data.daily as Record<string, unknown>
	stormDaily.weather_code = [95, 1, 1, 1, 1, 1, 1]
	const report = parseWeatherForecast(data)
	assert(report !== null)
	const lines = formatWeatherBlock(report)
	assertEquals(lines[0], '⛈️ *ALERTA DE TEMPESTADE*')
	assert(lines[1].length > 0)
	assert(!lines[1].includes('—'))
	assert(!lines[1].includes('–'))
	// storm alert comes before the condition line
	assert(lines[2].includes('*Clima no campus:*'))
})

Deno.test('formatWeatherBlock: UV extremo at >= 11', () => {
	const data = fixture()
	const uvDaily = data.daily as Record<string, unknown>
	uvDaily.uv_index_max = [11, 8, 8, 8, 8, 8, 8]
	const report = parseWeatherForecast(data)
	assert(report !== null)
	const lines = formatWeatherBlock(report)
	assert(lines.includes('   • UV 11 (extremo)'))
})
