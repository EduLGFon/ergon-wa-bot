// menuDates_test - pure tests for menu date helpers
import { deepEqual, strictEqual } from 'node:assert/strict'
import {
	calendarYearsForWindow,
	menuRssUrlFor,
	menuUrlFor,
	nextWeekdays,
	weekRangeLabel,
} from './menuDates.ts'
import { sendWeeklyDigest } from '@plugin/weeklyDigest.ts'
import type { ParsedMenuResult } from '@util/menuParser.ts'
import type { WeatherReport } from '@util/weather.ts'
import type { CalendarCache } from '@util/calendarCache.ts'

Deno.test('menuDates: builds menu and rss urls', () => {
	const date = new Date(2026, 11, 7)
	strictEqual(
		menuUrlFor(date, 'https://example.com/cardapio'),
		'https://example.com/cardapio/2026-12-07',
	)
	strictEqual(
		menuRssUrlFor(date, 'https://example.com/cardapio'),
		'https://example.com/cardapio/rss/2026-12-07',
	)
})

Deno.test('menuDates: single-digit month padding in urls', () => {
	const date = new Date(2026, 0, 5)
	strictEqual(
		menuUrlFor(date, 'https://example.com/cardapio'),
		'https://example.com/cardapio/2026-01-05',
	)
})

Deno.test('menuDates: nextWeekdays skips weekends', () => {
	const from = new Date(2026, 11, 5) // Saturday
	const days = nextWeekdays(from, 5)
	deepEqual(
		days.map((d) => d.getDate()),
		[7, 8, 9, 10, 11],
	)
})

Deno.test('menuDates: weekRangeLabel formats dd/mm range', () => {
	const dates = [new Date(2026, 11, 7), new Date(2026, 11, 13)]
	strictEqual(weekRangeLabel(dates), '07/12 a 13/12')
})

Deno.test('menuDates: calendarYearsForWindow crosses year boundary', () => {
	deepEqual(calendarYearsForWindow(new Date(2026, 11, 29), 7), [2026, 2027])
	deepEqual(calendarYearsForWindow(new Date(2026, 11, 7), 7), [2026])
})

Deno.test('weeklyDigest: dependency injection fetches 5 weekdays once each', async () => {
	const now = new Date(2026, 11, 6) // Sunday
	const fetched: string[] = []
	let weatherCalls = 0
	let calendarCalls = 0
	const sent: { group: string; msg: string }[] = []

	const menu: ParsedMenuResult = { hasMenu: true, rawFullText: '' }

	await sendWeeklyDigest({
		now,
		fetchMenu: async (date: Date) => {
			await Promise.resolve()
			fetched.push(date.toISOString().slice(0, 10))
			return menu
		},
		fetchWeather: async () => {
			await Promise.resolve()
			weatherCalls++
			return {
				today: {} as never,
				days: [],
				windows: [],
				tip: '',
				formattedLine: '',
			} as unknown as WeatherReport
		},
		loadCalendar: async (_date: Date, _days?: number) => {
			await Promise.resolve()
			calendarCalls++
			return {
				events: {},
				years: [2026],
				updatedAt: new Date(2026, 11, 6),
				stale: false,
			} as CalendarCache
		},
		groups: ['g1', 'g2'],
		send: async (group: string, msg: string) => {
			await Promise.resolve()
			sent.push({ group, msg })
		},
	})

	strictEqual(fetched.length, 5)
	strictEqual(weatherCalls, 1)
	strictEqual(calendarCalls, 1)
	strictEqual(sent.length, 2)
	strictEqual(sent[0].group, 'g1')
	strictEqual(sent[1].group, 'g2')
})
