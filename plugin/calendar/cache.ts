// cache - calendar cache update
import { downloadAndConvertPdf, fetchCalendarLinks } from './fetch.ts'
import { parseResolutionText } from './parseResolution.ts'
import { parseBaseCalendarText } from './parseBase.ts'
import type { CalendarEvent } from './types.ts'

export async function updateCalendarCache(year?: number): Promise<Record<string, CalendarEvent[]>> {
	const now = new Date()
	const yearsToUpdate: number[] = []
	const primaryYear = year ?? now.getFullYear()
	yearsToUpdate.push(primaryYear)

	// In December, refresh the next year too when the 7-day window crosses 31/12.
	if (year === undefined) {
		const end = new Date(now)
		end.setDate(end.getDate() + 7)
		if (now.getMonth() === 11 && end.getFullYear() !== now.getFullYear()) {
			yearsToUpdate.push(now.getFullYear() + 1)
		}
	}

	const merged: Record<string, CalendarEvent[]> = {}
	for (const y of yearsToUpdate) {
		try {
			const { base, resolutions } = await fetchCalendarLinks(y)
			await Deno.mkdir('conf/gen/cache', { recursive: true })
			await Deno.mkdir('conf/gen/temp', { recursive: true })
			const baseTxtPath = `conf/gen/temp/cal_${y}.txt`
			const baseText = await downloadAndConvertPdf(base, baseTxtPath)
			const events = parseBaseCalendarText(baseText, y)
			for (let i = 0; i < resolutions.length; i++) {
				const resTxtPath = `conf/gen/temp/cal_${y}_res_${i}.txt`
				const resText = await downloadAndConvertPdf(resolutions[i], resTxtPath)
				parseResolutionText(resText, events, y)
			}
			await Deno.writeTextFile(
				`conf/gen/cache/calendar_${y}.json`,
				JSON.stringify(events, null, 2),
			)
			for (const key in events) {
				if (!merged[key]) merged[key] = []
				merged[key].push(...(events[key] || []))
			}
		} catch (e) {
			print('CALENDAR', `Failed to update calendar cache for ${y}`, e, 'red')
		}
	}

	return merged
}
