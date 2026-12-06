import { assertEquals } from 'jsr:@std/assert'
import {
	analyzeCalendarEvents,
	formatCalendarBlock,
	formatWeekdayDate,
	parseDateKey,
} from './calendarAnalytics.ts'

Deno.test('parseDateKey valid', () => {
	const d = parseDateKey('07/12/2026')
	assertEquals(d?.getFullYear(), 2026)
	assertEquals(d?.getMonth(), 11)
	assertEquals(d?.getDate(), 7)
})

Deno.test('analyze empty events hasEvents false-ish', () => {
	const c = analyzeCalendarEvents({}, new Date(2026, 11, 7))
	assertEquals(c.hasEvents, false)
	assertEquals(c.upcomingEvents.length, 0)
})

Deno.test('formatCalendarBlock null returns empty', () => {
	assertEquals(formatCalendarBlock(null), [])
})

Deno.test('formatWeekdayDate', () => {
	assertEquals(formatWeekdayDate(new Date(2026, 11, 7)), 'seg, 07/12')
})
