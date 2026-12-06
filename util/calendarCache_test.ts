import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { loadCalendarCache } from './calendarCache.ts'

Deno.test('loadCalendarCache multi-year across 31/12', async () => {
	const dir = await Deno.makeTempDir({ dir: '/tmp/opencode' })
	try {
		await Deno.writeTextFile(
			`${dir}/calendar_2026.json`,
			JSON.stringify({
				'28/12/2026': [{
					periodo: 'G',
					grupo: '',
					responsavel: 'estudante',
					atividade: 'A',
				}],
			}),
		)
		await Deno.writeTextFile(
			`${dir}/calendar_2027.json`,
			JSON.stringify({
				'02/01/2027': [{
					periodo: 'G',
					grupo: '',
					responsavel: 'professor',
					atividade: 'B',
				}],
			}),
		)
		const now = new Date(2026, 11, 28)
		const c = await loadCalendarCache(now, 7, dir)
		deepStrictEqual(c.years, [2026, 2027])
		strictEqual(Object.keys(c.events).includes('28/12/2026'), true)
		strictEqual(Object.keys(c.events).includes('02/01/2027'), true)
		strictEqual(c.updatedAt instanceof Date, true)
	} finally {
		await Deno.remove(dir, { recursive: true })
	}
})

Deno.test('loadCalendarCache oldest mtime updatedAt and stale boundary', async () => {
	const dir = await Deno.makeTempDir({ dir: '/tmp/opencode' })
	try {
		await Deno.writeTextFile(`${dir}/calendar_2026.json`, JSON.stringify({}))
		const now = new Date(2026, 11, 7)
		const freshTime = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
		await Deno.utime(`${dir}/calendar_2026.json`, freshTime, freshTime)
		let c = await loadCalendarCache(now, 7, dir)
		strictEqual(c.stale, false)

		const staleTime = new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000)
		await Deno.utime(`${dir}/calendar_2026.json`, staleTime, staleTime)
		c = await loadCalendarCache(now, 7, dir)
		strictEqual(c.stale, true)
	} finally {
		await Deno.remove(dir, { recursive: true })
	}
})

Deno.test('loadCalendarCache per-file skip', async () => {
	const dir = await Deno.makeTempDir({ dir: '/tmp/opencode' })
	try {
		await Deno.writeTextFile(`${dir}/calendar_2026.json`, JSON.stringify({ '07/12/2026': [] }))
		const now = new Date(2026, 11, 28)
		const c = await loadCalendarCache(now, 7, dir)
		deepStrictEqual(c.years, [2026])
		strictEqual(c.updatedAt instanceof Date, true)
	} finally {
		await Deno.remove(dir, { recursive: true })
	}
})

Deno.test('loadCalendarCache missing dir all null', async () => {
	const c = await loadCalendarCache(
		new Date(2026, 11, 7),
		7,
		'/tmp/opencode/no-such-dir-xyz',
	)
	deepStrictEqual(c.years, [])
	strictEqual(c.updatedAt, null)
	strictEqual(c.stale, true)
})
