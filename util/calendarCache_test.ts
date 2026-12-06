// calendarCache_test - tests for multi-year calendar cache loading
import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { buildCalendarCache } from './calendarCache.ts'
import type { CalendarCacheEntry } from './calendarCache.ts'

Deno.test('buildCalendarCache multi-year across 31/12', () => {
	const now = new Date(2026, 11, 28)
	const entries: CalendarCacheEntry[] = [
		{
			year: 2026,
			events: {
				'28/12/2026': [{
					periodo: 'G',
					grupo: '',
					responsavel: 'estudante',
					atividade: 'A',
				}],
			},
			mtimeMs: now.getTime(),
		},
		{
			year: 2027,
			events: {
				'02/01/2027': [{
					periodo: 'G',
					grupo: '',
					responsavel: 'professor',
					atividade: 'B',
				}],
			},
			mtimeMs: now.getTime() - 1000,
		},
	]
	const c = buildCalendarCache(entries, now, 7)
	deepStrictEqual(c.years, [2026, 2027])
	strictEqual(Object.keys(c.events).includes('28/12/2026'), true)
	strictEqual(Object.keys(c.events).includes('02/01/2027'), true)
	strictEqual(c.updatedAt instanceof Date, true)
	strictEqual(c.updatedAt!.getTime(), now.getTime() - 1000)
})

Deno.test('buildCalendarCache oldest mtime stale boundary', () => {
	const now = new Date(2026, 11, 7)
	const freshMs = now.getTime() - 7 * 24 * 60 * 60 * 1000
	const cFresh = buildCalendarCache(
		[{ year: 2026, events: {}, mtimeMs: freshMs }],
		now,
		7,
	)
	strictEqual(cFresh.stale, false)

	const staleMs = now.getTime() - 9 * 24 * 60 * 60 * 1000
	const cStale = buildCalendarCache(
		[{ year: 2026, events: {}, mtimeMs: staleMs }],
		now,
		7,
	)
	strictEqual(cStale.stale, true)
})

Deno.test('buildCalendarCache per-file skip and invalid entries', () => {
	const now = new Date(2026, 11, 28)
	const entries: CalendarCacheEntry[] = [
		{ year: 2026, events: { '07/12/2026': [] }, mtimeMs: now.getTime() },
		// 2027 missing => skipped
	]
	const c = buildCalendarCache(entries, now, 7)
	deepStrictEqual(c.years, [2026])
	strictEqual(c.updatedAt instanceof Date, true)

	const invalid = buildCalendarCache(
		[{ year: 2026, events: null as unknown as Record<string, never>, mtimeMs: now.getTime() }],
		now,
		7,
	)
	deepStrictEqual(invalid.years, [])
	strictEqual(invalid.updatedAt, null)
	strictEqual(invalid.stale, true)
})

Deno.test('buildCalendarCache missing all -> null/stale', () => {
	const now = new Date(2026, 11, 7)
	const c = buildCalendarCache([], now, 7)
	deepStrictEqual(c.years, [])
	strictEqual(c.updatedAt, null)
	strictEqual(c.stale, true)
})
