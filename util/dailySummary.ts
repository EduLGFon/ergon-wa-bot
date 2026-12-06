// dailySummary - deterministic daily bulletin and weekly digest composition
// - shared formatters only: weather block, menu block/changes, calendar block
// - Resumo do dia bullet selection lives here; classification/rendering do not
import { areDuplicateActivities } from '@plugin/calendarParser.ts'
import {
	type ClassifiedCalendar,
	formatCalendarBlock,
	formatRelativeDays,
	formatWeekdayDate,
	formatWeekdayFullDate,
} from '@util/calendarAnalytics.ts'
import { formatMenuBlock } from '@util/menuSummary.ts'
import { formatMenuChanges, type MenuChange } from '@util/menuDiff.ts'
import { getNextBulletinTitle } from '@util/bulletinTitles.ts'
import { formatWeatherBlock, type WeatherReport } from '@util/weather.ts'
import { type ParsedMenuResult } from '@util/menuParser.ts'

export interface DailySummaryInput {
	date: Date
	weather: WeatherReport | null
	menu: ParsedMenuResult | null
	calendar: ClassifiedCalendar | null
	calendarMeta?: { updatedAt?: string; stale?: boolean }
	menuChanges?: MenuChange[]
	tomorrowMenu?: ParsedMenuResult | null
	bulletinTitle?: string
}

export interface WeeklyMenuDay {
	date: Date
	menu: ParsedMenuResult | null
}

export interface WeeklyDigestInput {
	weekStart: Date
	menus: WeeklyMenuDay[]
	weather: WeatherReport | null
	calendar: ClassifiedCalendar | null
	calendarMeta?: { updatedAt?: string; stale?: boolean }
	bulletinTitle?: string
}

// Legacy shape still sent by plugin/menuScraping.ts until the scheduler unit
// passes `date`. Drop this overload when that call site is migrated.
interface LegacyDailySummaryInput extends Omit<DailySummaryInput, 'date'> {
	date?: Date
	dateStr: string
}

const BULLET = '   • '
const EMPTY_SUMMARY = '   • _Sem informações disponíveis hoje._'

export function generateDailySummary(input: DailySummaryInput): Promise<string>
export function generateDailySummary(input: LegacyDailySummaryInput): Promise<string>
export async function generateDailySummary(
	input: DailySummaryInput | LegacyDailySummaryInput,
): Promise<string> {
	const date = resolveInputDate(input)
	const title = formatHeaderTitle(input.bulletinTitle ?? await getNextBulletinTitle())
	const blocks: string[] = [`📡 ${title} - *${formatWeekdayFullDate(date)}*`]

	const resumo = collectBullets([
		weatherResumo(input.weather),
		lunchResumo(input.menu),
		calendarResumo(input.calendar),
	])
	blocks.push(['⚡ *Resumo do dia*', ...resumo].join('\n'))

	const weatherLines = formatWeatherBlock(input.weather)
	if (weatherLines.length > 0) blocks.push(weatherLines.join('\n'))

	if (input.menuChanges && input.menuChanges.length > 0) {
		const changes = formatMenuChanges(input.menuChanges).split('\n')
		blocks.push(
			['🔄 *Cardápio atualizado*', ...changes.map((line) => `   ${line}`)].join('\n'),
		)
	}

	const menuLines = formatMenuBlock(input.menu, {
		dateLabel: formatWeekdayDate(date),
		tomorrow: input.tomorrowMenu,
		tomorrowLabel: formatWeekdayDate(addDays(date, 1)),
	})
	blocks.push(menuLines.join('\n'))

	const calendarLines = formatCalendarBlock(input.calendar, input.calendarMeta)
	if (calendarLines.length > 0) blocks.push(calendarLines.join('\n'))

	return blocks.join('\n\n')
}

// deno-lint-ignore require-await -- keep the async contract for callers and tests
export async function generateWeeklyDigest(input: WeeklyDigestInput): Promise<string> {
	const blocks: string[] = [`🗓️ *SEMANA CEUNES* - ${weekRangeLabel(input.weekStart)}`]

	blocks.push(
		[
			'⚡ *Resumo*',
			...collectBullets([
				weeklyWeatherResumo(input.weather),
				weeklyMenuResumo(input.menus),
				calendarResumo(input.calendar),
			]),
		].join('\n'),
	)
	blocks.push(['☀️ *Clima*', ...weeklyWeatherLines(input.weather)].join('\n'))
	blocks.push(['🍽️ *RU da semana*', ...weeklyMenuLines(input.menus)].join('\n'))
	blocks.push(['🎓 *Prazos*', ...weeklyDeadlineLines(input.calendar)].join('\n'))
	blocks.push(['🛑 *Feriados*', ...weeklyHolidayLines(input.calendar)].join('\n'))
	blocks.push(['🔄 *Atualizado*', ...weeklyFreshnessLines(input.calendarMeta)].join('\n'))

	return blocks.join('\n\n')
}

function formatHeaderTitle(raw: string): string {
	const t = raw.trim()
	if (t.includes('*')) return t
	const match = t.match(
		/^([\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}\u200D\uFE0F\u2600-\u27BF\uE000-\uF8FF\s]+)(.*)$/u,
	)
	if (match && match[2].trim()) {
		return `${match[1].trim()} *${match[2].trim()}*`
	}
	return `*${t}*`
}

function resolveInputDate(input: DailySummaryInput | LegacyDailySummaryInput): Date {
	if (input.date) return input.date
	const dateStr = 'dateStr' in input ? input.dateStr : ''
	const match = /^(\d{1,2})\/(\d{1,2})$/.exec(dateStr)
	if (!match) return new Date()
	const now = new Date()
	return new Date(now.getFullYear(), Number(match[2]) - 1, Number(match[1]), 12)
}

function addDays(date: Date, days: number): Date {
	const result = new Date(date)
	result.setDate(result.getDate() + days)
	return result
}

function parseIsoDay(value: string): Date | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
	if (!match) return null
	const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)
	return Number.isNaN(date.getTime()) ? null : date
}

function collectBullets(lines: (string | null)[]): string[] {
	const bullets = lines.filter((line): line is string => Boolean(line)).slice(0, 3)
	return bullets.length > 0 ? bullets : [EMPTY_SUMMARY]
}

function weatherResumo(weather: WeatherReport | null): string | null {
	if (!weather) return null
	if (weather.today.storm) return `${BULLET}⛈️ *Tempestade* prevista, evite áreas abertas`
	if (weather.windows.length === 0) {
		const today = weather.today
		return `${BULLET}${today.emoji} ${today.condition}, ${today.apparentMin}-${today.apparentMax}°C`
	}
	const worst = weather.windows.reduce((a, b) => (b.rainProb > a.rainProb ? b : a))
	if (worst.rainProb >= 20) {
		return `${BULLET}🌧️ Chuva à ${worst.label}: ${worst.rainProb}% (${worst.rainMm} mm)`
	}
	if (worst.rainProb > 0) return `${BULLET}🌦️ Pouca chuva à ${worst.label}: ${worst.rainProb}%`
	return `${BULLET}☀️ Sem chuva prevista`
}

function lunchResumo(menu: ParsedMenuResult | null): string | null {
	const lunch = menu?.lunch
	if (!lunch) return null
	const main = lunch.mainDish || 'Prato do dia'
	const option = lunch.optionDish ? ` _(opção: ${lunch.optionDish})_` : ''
	return `${BULLET}🍛 Almoço: ${main}${option}`
}

function calendarResumo(calendar: ClassifiedCalendar | null): string | null {
	if (!calendar) return null
	const holiday = calendar.holidays[0]
	const upcoming = calendar.upcomingEvents[0]
	if (holiday && (!upcoming || holiday.daysUntil <= upcoming.daysUntil)) {
		return holiday.daysUntil === 0
			? `${BULLET}🛑 Feriado hoje: ${holiday.event.atividade}`
			: `${BULLET}🛑 Feriado ${holiday.dateLabel}: ${holiday.event.atividade}`
	}
	if (upcoming) {
		const relative = formatRelativeDays(upcoming.daysUntil)
		return `${BULLET}⏭️ ${upcoming.event.atividade} (${upcoming.dateLabel}, ${relative})`
	}
	if (holiday) {
		return `${BULLET}🛑 Feriado ${holiday.dateLabel}: ${holiday.event.atividade}`
	}
	const ending = calendar.endingTodayEvents[0]
	if (ending) return `${BULLET}🚨 Termina hoje: ${ending.atividade}`
	const newEvent = calendar.newStudentEvents[0] ?? calendar.newOtherEvents[0]
	if (newEvent) return `${BULLET}🔔 Novo hoje: ${newEvent.atividade}`
	return null
}

function weeklyWeatherResumo(weather: WeatherReport | null): string | null {
	if (!weather || weather.days.length === 0) return null
	const stormDay = weather.days.find((day) => day.storm)
	if (stormDay) {
		const date = parseIsoDay(stormDay.date)
		return `${BULLET}⛈️ Tempestade${date ? ` na ${formatWeekdayDate(date)}` : ''}`
	}
	const wettest = weather.days.reduce((a, b) => (b.rainProb > a.rainProb ? b : a))
	const date = parseIsoDay(wettest.date)
	const when = date ? ` na ${formatWeekdayDate(date)}` : ''
	if (wettest.rainProb >= 20) return `${BULLET}🌧️ Chuva${when}: ${wettest.rainProb}%`
	return `${BULLET}☀️ Semana sem chuva relevante`
}

function weeklyMenuResumo(menus: WeeklyMenuDay[]): string | null {
	if (menus.length === 0) return `${BULLET}🍽️ _Cardápios ainda não divulgados._`
	const available = menus.filter((day) => day.menu?.hasMenu).length
	if (available === 0) return `${BULLET}🍽️ _Cardápios ainda não divulgados._`
	return `${BULLET}🍽️ ${available} de ${menus.length} cardápios divulgados`
}

function weeklyWeatherLines(weather: WeatherReport | null): string[] {
	if (!weather || weather.days.length === 0) return [`${BULLET}_Previsão indisponível._`]
	return weather.days.map((day) => {
		const date = parseIsoDay(day.date)
		const label = date ? formatWeekdayDate(date) : day.date
		return `${BULLET}${label}: ${day.emoji} ${day.tempMin}-${day.tempMax}°C, chuva ${day.rainProb}%`
	})
}

function weeklyMenuLines(menus: WeeklyMenuDay[]): string[] {
	if (menus.length === 0) return [`${BULLET}_Cardápios ainda não divulgados._`]
	return menus.map((day) => {
		const label = formatWeekdayDate(day.date)
		const meal = day.menu?.lunch ?? day.menu?.dinner
		if (!day.menu?.hasMenu || !meal?.mainDish) {
			return `${BULLET}${label}: _cardápio não divulgado_`
		}
		const option = meal.optionDish ? ` _(opção: ${meal.optionDish})_` : ''
		return `${BULLET}${label}: ${meal.mainDish}${option}`
	})
}

function weeklyDeadlineLines(calendar: ClassifiedCalendar | null): string[] {
	if (!calendar) return [`${BULLET}_Calendário indisponível._`]
	const holidayActivities = calendar.holidays.map((holiday) => holiday.event.atividade)
	const isHoliday = (atividade: string): boolean =>
		holidayActivities.some((holiday) => areDuplicateActivities(holiday, atividade))
	const items = calendar.upcomingEvents.filter((item) => !isHoliday(item.event.atividade))
		.slice(0, 8)
	if (items.length === 0) return [`${BULLET}_Sem prazos nesta semana._`]
	return items.map((item) => `${BULLET}${item.dateLabel} - ${item.event.atividade}`)
}

function weeklyHolidayLines(calendar: ClassifiedCalendar | null): string[] {
	if (!calendar) return [`${BULLET}_Calendário indisponível._`]
	if (calendar.holidays.length === 0) return [`${BULLET}_Sem feriados._`]
	return calendar.holidays.map((holiday) =>
		`${BULLET}${holiday.dateLabel} - ${holiday.event.atividade}`
	)
}

function weeklyFreshnessLines(meta?: { updatedAt?: string; stale?: boolean }): string[] {
	if (!meta?.updatedAt) return [`${BULLET}_Horário de atualização indisponível._`]
	if (meta.stale) {
		return [`${BULLET}⚠️ *Cache de ${meta.updatedAt}* - atualização semanal falhou`]
	}
	return [`${BULLET}${meta.updatedAt}`]
}

function pad2(value: number): string {
	return String(value).padStart(2, '0')
}

function dayMonth(date: Date): string {
	return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}`
}

function weekRangeLabel(weekStart: Date): string {
	return `${dayMonth(weekStart)} a ${dayMonth(addDays(weekStart, 6))}`
}
