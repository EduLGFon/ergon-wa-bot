// calendarCache - load multi-year calendar cache with freshness (read-only)
import type { CalendarEvent } from '@plugin/calendarParser.ts'

export interface CalendarCache {
	events: Record<string, CalendarEvent[]>
	years: number[]
	updatedAt: Date | null
	stale: boolean
}

export interface CalendarCacheEntry {
	year: number
	events: Record<string, CalendarEvent[]>
	mtimeMs: number | null
}

export function buildCalendarCache(
	entries: CalendarCacheEntry[],
	now: Date = new Date(),
	lookaheadDays: number = 7,
): CalendarCache {
	const yearsToTry = new Set<number>()
	const currentYear = now.getFullYear()
	yearsToTry.add(currentYear)
	const end = new Date(now)
	end.setDate(end.getDate() + lookaheadDays)
	if (end.getFullYear() !== currentYear) yearsToTry.add(end.getFullYear())

	const events: Record<string, CalendarEvent[]> = {}
	const loadedYears: number[] = []
	let oldestMtimeMs: number | null = null

	for (const y of yearsToTry) {
		const entry = entries.find((e) => e.year === y)
		if (!entry) continue
		let valid = true
		try {
			if (!entry.events || typeof entry.events !== 'object') valid = false
		} catch {
			valid = false
		}
		if (!valid) continue
		for (const k in entry.events) {
			if (!events[k]) events[k] = []
			events[k].push(...(entry.events[k] || []))
		}
		loadedYears.push(y)
		if (entry.mtimeMs !== null) {
			if (oldestMtimeMs === null || entry.mtimeMs < oldestMtimeMs) {
				oldestMtimeMs = entry.mtimeMs
			}
		}
	}

	loadedYears.sort((a, b) => a - b)
	const updatedAt = oldestMtimeMs === null ? null : new Date(oldestMtimeMs)
	const stale = oldestMtimeMs === null
		? true
		: (now.getTime() - oldestMtimeMs) > 8 * 24 * 60 * 60 * 1000

	return {
		events,
		years: loadedYears,
		updatedAt,
		stale,
	}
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

	const entries: CalendarCacheEntry[] = []
	for (const y of yearsToTry) {
		const path = `${baseDir}/calendar_${y}.json`
		try {
			const stat = await Deno.stat(path)
			const text = await Deno.readTextFile(path)
			const data = JSON.parse(text) as Record<string, CalendarEvent[]>
			entries.push({ year: y, events: data, mtimeMs: stat.mtime?.getTime() ?? null })
		} catch {
			// missing or invalid file: skip
		}
	}

	return buildCalendarCache(entries, now, lookaheadDays)
}
