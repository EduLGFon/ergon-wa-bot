// weeklyDigest - Sunday weekly digest send
// Fetches next Mon-Fri menus, composes one message per group
import { generateWeeklyDigest, type WeeklyMenuDay } from '@util/dailySummary.ts'
import { fetchWeatherForecast, type WeatherReport } from '@util/weather.ts'
import { type CalendarCache, loadCalendarCache } from '@util/calendarCache.ts'
import { analyzeCalendarEvents } from '@util/calendarAnalytics.ts'
import { updateCalendarCache } from '@plugin/calendarParser.ts'
import { nextWeekdays } from '@util/menuDates.ts'
import { delay, randomDelay } from '@util/functions.ts'
import { getNextBulletinTitle } from '@util/bulletinTitles.ts'
import type { ParsedMenuResult } from '@util/menuParser.ts'

export interface WeeklyDigestDeps {
	now?: Date
	fetchMenu?: (date: Date) => Promise<ParsedMenuResult | null>
	fetchWeather?: () => Promise<WeatherReport | null>
	loadCalendar?: (date: Date, days?: number) => Promise<CalendarCache>
	send?: (group: string, msg: string) => Promise<unknown>
	groups?: string[]
}

function pad2(n: number): string {
	return String(n).padStart(2, '0')
}

export async function sendWeeklyDigest(deps: WeeklyDigestDeps = {}): Promise<void> {
	await randomDelay()

	const now = deps.now ?? new Date()
	const fetchMenu = deps.fetchMenu ?? (async (date: Date) => {
		const scrapMod = await import('@plugin/menuScraping.ts')
		return await scrapMod.default(0, date)
	})
	const fetchWeather = deps.fetchWeather ?? fetchWeatherForecast
	const loadCalendar = deps.loadCalendar ?? loadCalendarCache
	const groups = deps.groups ?? (
		Deno.env.get('DEV')
			? [Deno.env.get('GROUPS0')!]
			: Deno.env.get('GROUPSMENU')?.split('|') ?? []
	)

	const dates = nextWeekdays(now, 5)
	const menus: WeeklyMenuDay[] = []

	for (const date of dates) {
		const menu = await fetchMenu(date)
		menus.push({ date, menu })
		await delay(1_000)
	}

	const weather = await fetchWeather()

	const weekStart = dates[0] ?? now
	let cacheData: CalendarCache
	try {
		cacheData = await loadCalendar(weekStart, 8)
		if (cacheData.years.length === 0) {
			await updateCalendarCache().catch(() => null)
			cacheData = await loadCalendar(weekStart, 8)
		}
	} catch {
		cacheData = { events: {}, years: [], updatedAt: null, stale: true }
	}

	const classified = cacheData.years.length > 0
		? analyzeCalendarEvents(cacheData.events, weekStart, 7)
		: null

	const updatedAt = cacheData.updatedAt
		? `${pad2(cacheData.updatedAt.getDate())}/${pad2(cacheData.updatedAt.getMonth() + 1)} ${
			pad2(cacheData.updatedAt.getHours())
		}:${pad2(cacheData.updatedAt.getMinutes())}`
		: undefined
	const calendarMeta = { updatedAt, stale: cacheData.stale }

	const bulletinTitle = await getNextBulletinTitle()
	const msg = await generateWeeklyDigest({
		weekStart,
		menus,
		weather,
		calendar: classified,
		calendarMeta,
		bulletinTitle,
	})

	const send = deps.send
	for (const g of groups) {
		if (!g) continue
		if (send) {
			await send(g, msg)
		} else {
			const { sendMsg } = await import('@util/msgAbstractions.ts')
			const msgCtx = await sendMsg.bind(g)(msg)
			await randomDelay()
			await sendMsg.bind(g)({ pin: msgCtx.msg.key, time: 86_400, type: 1 })
		}
		await randomDelay()
	}
}
