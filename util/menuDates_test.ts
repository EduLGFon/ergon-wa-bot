// menuDates_test - pure tests for menu date helpers
import { deepEqual, strictEqual } from 'node:assert/strict'
import { menuRssUrlFor, menuUrlFor, nextWeekdays, weekRangeLabel } from './menuDates.ts'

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
