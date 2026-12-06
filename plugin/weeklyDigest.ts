// weeklyDigest - Sunday weekly digest send
// Fetches next Mon-Fri menus, composes one message per group
import { generateWeeklyDigest, type WeeklyMenuDay } from '@util/dailySummary.ts'
import { fetchWeatherForecast } from '@util/weather.ts'
import { loadCalendarCache } from '@util/calendarCache.ts'
import { analyzeCalendarEvents } from '@util/calendarAnalytics.ts'
import { updateCalendarCache } from '@plugin/calendarParser.ts'
import { nextWeekdays } from '@util/menuDates.ts'
import { delay, randomDelay } from '@util/functions.ts'
import { sendMsg } from '@util/msgAbstractions.ts'
import { getNextBulletinTitle } from '@util/bulletinTitles.ts'

function pad2(n: number): string {
	return String(n).padStart(2, '0')
}

export async function sendWeeklyDigest(): Promise<void> {
	await randomDelay()

	const dates = nextWeekdays(new Date(), 5)
	const menus: WeeklyMenuDay[] = []

	const scrapMod = await import('@plugin/menuScraping.ts')
	const scrapURMenu = scrapMod.default

	for (const date of dates) {
		const menu = await scrapURMenu(0, date)
		menus.push({ date, menu })
		await delay(1_000)
	}

	const weather = await fetchWeatherForecast()

	const weekStart = dates[0] ?? new Date()
	let cacheData = await loadCalendarCache(weekStart, 8)
	if (cacheData.years.length === 0) {
		await updateCalendarCache().catch(() => null)
		cacheData = await loadCalendarCache(weekStart, 8)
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

	const groups = Deno.env.get('DEV')
		? [Deno.env.get('GROUPS0')!]
		: Deno.env.get('GROUPSMENU')?.split('|') ?? []

	for (const g of groups) {
		if (!g) continue
		const msgCtx = await sendMsg.bind(g)(msg)
		await randomDelay()
		await sendMsg.bind(g)({ pin: msgCtx.msg.key, time: 86_400, type: 1 })
		await randomDelay()
	}
}
