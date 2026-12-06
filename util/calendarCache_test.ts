import { assertEquals } from 'jsr:@std/assert'
import { loadCalendarCache } from './calendarCache.ts'

Deno.test('loadCalendarCache missing files', async () => {
	const c = await loadCalendarCache(
		new Date(2026, 11, 7),
		7,
		'/tmp/opencode/worktrees/bulletin-v2-u2/conf/gen/cache-missing',
	)
	assertEquals(c.years, [])
	assertEquals(c.updatedAt, null)
	assertEquals(c.stale, true)
})
