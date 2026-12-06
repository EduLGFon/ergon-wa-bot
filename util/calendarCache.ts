// calendarCache - load multi-year calendar cache with freshness (read-only)
import type { CalendarEvent } from '@plugin/calendarParser.ts'

export interface CalendarCache {
	events: Record<string, CalendarEvent[]>
	years: number[]
	updatedAt: Date | null
	stale: boolean
}

export async function loadCalendarCache(
	now: Date = new Date(),
	lookaheadDays: number = 7,
	baseDir: string = 'conf/gen/cache',
): Promise<CalendarCache> {
	const yearsToTry = new Set<number>()
	const currentYear = now.getFullYear()
	yearsToTry.add(currentYear)
	const end = new Date(now)
	end.setDate(end.getDate() + lookaheadDays)
	if (end.getFullYear() !== currentYear) yearsToTry.add(end.getFullYear())

	const events: Record<string, CalendarEvent[]> = {}
	const loadedYears: number[] = []
	let oldestMtime: Date | null = null

	for (const y of yearsToTry) {
		const path = `${baseDir}/calendar_${y}.json`
		try {
			const stat = await Deno.stat(path)
			const text = await Deno.readTextFile(path)
			const data = JSON.parse(text) as Record<string, CalendarEvent[]>
			for (const k in data) {
				if (!events[k]) events[k] = []
				events[k].push(...(data[k] || []))
			}
			loadedYears.push(y)
			if (stat.mtime) {
				if (oldestMtime === null || stat.mtime < oldestMtime) oldestMtime = stat.mtime
			}
		} catch {
			// missing or invalid file: skip
		}
	}

	loadedYears.sort((a, b) => a - b)
	const stale = oldestMtime === null
		? true
		: (now.getTime() - oldestMtime.getTime()) > 8 * 24 * 60 * 60 * 1000

	return {
		events,
		years: loadedYears,
		updatedAt: oldestMtime,
		stale,
	}
}
