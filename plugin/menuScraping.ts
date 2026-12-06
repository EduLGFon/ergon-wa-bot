// Menu scraping - RU menu scrape plus daily bulletin
// Schedules menu sends, update checks and calendar cron
// Builds summary with weather and calendar events
import { analyzeCalendarEvents, type ClassifiedCalendar } from '@util/calendarAnalytics.ts'
import { loadCalendarCache } from '@util/calendarCache.ts'
import { type ParsedMenuResult, parseMenuHtml, parseMenuRss } from '@util/menuParser.ts'
import { chooseMenu, shouldRetry } from '@util/menuSelection.ts'
import { updateCalendarCache } from '@plugin/calendarParser.ts'
import { generateDailySummary } from '@util/dailySummary.ts'
import { diffMenus, type MenuChange, menuSignature } from '@util/menuDiff.ts'
import { delay, randomDelay } from '@util/functions.ts'
import { fetchWeatherForecast } from '@util/weather.ts'
import { sendMsg } from '@util/msgAbstractions.ts'
import { menuRssUrlFor, menuUrlFor } from '@util/menuDates.ts'
import cache from '@plugin/cache.ts'

let day = '',
	month = ''
const numPadding = (n: number) => (n < 10 ? '0' + n : n.toString()) // 4 => 04
updateDate()

export function scheduleURMenuMsg() {
	// Deno.cron runs in UTC, so we translate UTC-3 (America/Sao_Paulo) to UTC
	// 6 AM UTC-3 = 9 AM UTC
	Deno.cron('Send UR Menu', '0 9 * * *', () => sendURMenu())

	// schedule checking for updates (7 AM - 7 PM UTC-3 = 10 AM - 10 PM UTC)
	Deno.cron('Check for Menu Updates', '*/15 10-22 * * 1-5', checkForUpdates)

	// schedule calendar update every Sunday at 3 AM UTC-3 (6 AM UTC)
	Deno.cron('Update Calendar Cache', '0 6 * * 7', async () => {
		try {
			await updateCalendarCache()
			print('MENUSCRAP', 'Calendar cache updated', 'green')
		} catch (e) {
			print('MENUSCRAP', 'Failed to update calendar cache', e, 'red')
		}
	})

	// weekly digest every Sunday 21:00 UTC (18:00 America/Sao_Paulo)
	Deno.cron('Send Weekly Digest', '0 21 * * 0', async () => {
		try {
			const { sendWeeklyDigest } = await import('@plugin/weeklyDigest.ts')
			await sendWeeklyDigest()
		} catch (e) {
			print('MENUSCRAP', 'Failed to send weekly digest', e, 'red')
		}
	})

	// run once on startup
	updateCalendarCache().catch(() => null)
}

const MENU_URL = 'https://restaurante.saomateus.ufes.br/cardapio'

interface ParsedMenuCache {
	date: string
	menu: ParsedMenuResult
}

function todayIso(date: Date = new Date()): string {
	const pad = (n: number) => (n < 10 ? '0' + n : n.toString())
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

async function readParsedMenuCache(): Promise<{ date: string; menu: ParsedMenuResult } | null> {
	try {
		const text = await Deno.readTextFile('conf/gen/cache/menu_parsed.json')
		const parsed = JSON.parse(text) as ParsedMenuCache | ParsedMenuResult
		if (parsed && typeof parsed === 'object' && 'menu' in parsed && 'date' in parsed) {
			return {
				date: (parsed as ParsedMenuCache).date,
				menu: (parsed as ParsedMenuCache).menu,
			}
		}
		// Legacy shape: bare menu without a date.
		return { date: '', menu: parsed as ParsedMenuResult }
	} catch {
		return null
	}
}

async function writeParsedMenuCache(
	menu: ParsedMenuResult,
	date: Date = new Date(),
): Promise<void> {
	if (!menu) return
	try {
		await Deno.mkdir('conf/gen/cache', { recursive: true })
		await Deno.writeTextFile(
			'conf/gen/cache/menu_parsed.json',
			JSON.stringify({ date: todayIso(date), menu }, null, 2),
		)
	} catch (e) {
		print('MENUSCRAP', 'Failed to write parsed menu cache', e, 'red')
	}
}

function formatDateKey(date: Date): string {
	const pad = (n: number) => (n < 10 ? '0' + n : n.toString())
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${
		pad(date.getMinutes())
	}`
}

async function checkForUpdates() {
	await randomDelay()
	const menu = await scrapURMenu()
	if (!menu || !menu.hasMenu) return

	const prev = await readParsedMenuCache()
	const today = todayIso()
	const sameDay = Boolean(prev && prev.date === today)
	const prevMenu = sameDay ? prev!.menu : null

	if (prevMenu && menuSignature(prevMenu) === menuSignature(menu)) return

	const changes = sameDay ? diffMenus(prevMenu, menu) : []
	if (
		sameDay && changes.length === 0 && prevMenu &&
		menuSignature(prevMenu) !== menuSignature(menu)
	) {
		// signature changed but no comparable field diff: skip empty update
		await writeParsedMenuCache(menu)
		await cache.save()
		return
	}
	if (changes.length === 0 && prevMenu) {
		// no actionable change
		await writeParsedMenuCache(menu)
		await cache.save()
		return
	}

	if (changes.length > 0) {
		print('MENUSCRAP', 'Menu updated', 'blue')
		await sendURMenu(menu, 1, changes)
	}
	await writeParsedMenuCache(menu)
	await cache.save()
}

export async function sendURMenu(
	menuData: ParsedMenuResult | null = null,
	updated = 0,
	menuChanges?: MenuChange[],
	tomorrowMenu?: ParsedMenuResult | null,
) {
	await randomDelay()
	updateDate()
	const date = new Date()

	// 1. Fetch menu if not provided
	const menu = menuData || (await scrapURMenu(0, date))

	// 2. Fetch weather forecast
	const weather = await fetchWeatherForecast()

	// 3. Process calendar events via multi-year cache
	let classifiedCalendar: ClassifiedCalendar | null = null
	let calendarMeta: { updatedAt?: string; stale?: boolean } | undefined
	try {
		let cacheData = await loadCalendarCache(date, 8)
		const hasAny = cacheData.years.length > 0
		if (!hasAny) {
			print('MENUSCRAP', 'Calendar cache missing. Fetching now...', 'yellow')
			await updateCalendarCache().catch((e) =>
				print('MENUSCRAP', 'Error initializing calendar cache', e, 'red')
			)
			cacheData = await loadCalendarCache(date, 8)
		}

		if (cacheData.years.length > 0) {
			classifiedCalendar = analyzeCalendarEvents(cacheData.events, date, 7)
			const updatedAt = cacheData.updatedAt ? formatDateKey(cacheData.updatedAt) : undefined
			calendarMeta = { updatedAt, stale: cacheData.stale }
		}
	} catch (e: any) {
		print('MENUSCRAP', 'Error reading calendar cache', e.stack || e, 'red')
	}

	const hasMenu = Boolean(menu && menu.hasMenu)
	const hasCalendar = Boolean(classifiedCalendar && classifiedCalendar.hasEvents)

	if (!hasMenu && !hasCalendar) {
		print('MENUSCRAP', 'No menu and no calendar events to send.', 'yellow')
		return
	}

	// 4. Tomorrow's menu
	let tomorrow: ParsedMenuResult | null = tomorrowMenu ?? null
	if (tomorrowMenu === undefined) {
		const tomorrowDate = new Date(date)
		tomorrowDate.setDate(tomorrowDate.getDate() + 1)
		tomorrow = await scrapURMenu(0, tomorrowDate)
	}

	// 5. Diff against cached parsed menu
	let changes: MenuChange[] | undefined = menuChanges
	if (changes === undefined) {
		const prev = await readParsedMenuCache()
		if (prev && prev.date === todayIso(date)) {
			const diff = diffMenus(prev.menu, menu)
			if (diff.length > 0 && menuSignature(prev.menu) !== menuSignature(menu ?? null)) {
				changes = diff
			} else {
				changes = undefined
			}
		}
	}
	if (changes && changes.length === 0) changes = undefined

	// 6. Generate summary
	const summary = await generateDailySummary({
		date,
		weather,
		menu,
		calendar: classifiedCalendar,
		calendarMeta,
		menuChanges: changes,
		tomorrowMenu: tomorrow,
	})

	// 7. Construct full message
	let msg = ''
	if (updated) {
		const dateStr = `${day}/${month}`
		msg = `🔄 *ATUALIZAÇÃO DO CARDÁPIO* - *${dateStr}*\n\n`
	}

	msg += summary.trim()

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

	if (menu?.rawFullText) {
		await Deno.writeTextFile('conf/gen/cache/menu.txt', menu.rawFullText)
	}
	await writeParsedMenuCache(menu as ParsedMenuResult, date)
}

async function fetchMenuSource(url: string): Promise<string> {
	const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
	if (!res.ok) throw new Error(`status=${res.status} url=${url}`)
	return await res.text()
}

export default async function scrapURMenu(
	retries = 0,
	date?: Date,
): Promise<ParsedMenuResult | null> {
	const target = date ?? new Date()
	updateDate()

	const url = menuUrlFor(target, MENU_URL)
	const rssUrl = menuRssUrlFor(target, MENU_URL)

	const [htmlResult, rssResult] = await Promise.allSettled([
		fetchMenuSource(url).then(parseMenuHtml),
		fetchMenuSource(rssUrl).then(parseMenuRss),
	])

	const htmlMenu = htmlResult.status === 'fulfilled' ? htmlResult.value : null
	const rssMenu = rssResult.status === 'fulfilled' ? rssResult.value : null
	const { menu: best, source } = chooseMenu(htmlMenu, rssMenu)

	if (best?.hasMenu) {
		if (source === 'rss') print('MENUSCRAP', 'Using RSS menu (more complete)', 'yellow')
		return best
	}

	if (htmlResult.status === 'rejected') {
		print('MENUSCRAP', 'HTML menu fetch failed', htmlResult.reason, 'red')
	}
	if (rssResult.status === 'rejected') {
		print('MENUSCRAP', 'RSS menu fetch failed', rssResult.reason, 'red')
	}

	const canRetry = shouldRetry(
		htmlResult.status === 'fulfilled',
		rssResult.status === 'fulfilled',
		best,
	)
	if (!canRetry) return null

	if (retries >= 5) {
		print('MENUSCRAP', 'Max retries reached, giving up', 'red')
		return null
	}
	await delay(30_000)
	await randomDelay()
	return await scrapURMenu(retries + 1, target)
}

function updateDate() {
	const date = new Date()
	day = global.menuDay || numPadding(date.getDate())
	month = numPadding(date.getMonth() + 1)
}
