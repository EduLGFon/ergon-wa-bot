// Tests for the pure topic matcher used by /find.
import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { type MappingRow, searchTopics } from './topic-search.ts'

function row(
	overrides: Partial<MappingRow> & { display_name: string; whatsapp_jid: string },
): MappingRow {
	return {
		telegram_topic_id: 1,
		chat_type: '1:1',
		created_at: 0,
		last_active_at: 0,
		archived: false,
		muted: false,
		telegram_chat_id: '1',
		bucket: 'personal',
		prompt_msg_id: null,
		profile_pic_url: null,
		profile_about: null,
		profile_msg_id: null,
		profile_pic_hash: null,
		...overrides,
	}
}

Deno.test('empty query returns no matches', () => {
	const rows = [row({ display_name: 'Alice', whatsapp_jid: '5511999999999@s.whatsapp.net' })]
	deepStrictEqual(searchTopics(rows, '   '), [])
	deepStrictEqual(searchTopics(rows, ''), [])
})

Deno.test('name substring matches case-insensitively', () => {
	const rows = [
		row({ display_name: 'Alice', whatsapp_jid: '1@s.whatsapp.net' }),
		row({ display_name: 'Bob', whatsapp_jid: '2@s.whatsapp.net' }),
	]
	deepStrictEqual(searchTopics(rows, 'ali').map((r) => r.display_name), ['Alice'])
})

Deno.test('accent folding matches', () => {
	const rows = [row({ display_name: 'José', whatsapp_jid: '1@s.whatsapp.net' })]
	deepStrictEqual(searchTopics(rows, 'jose').map((r) => r.display_name), ['José'])
})

Deno.test('digit match uses jid local part with at least 3 digits', () => {
	const rows = [
		row({ display_name: 'Alice', whatsapp_jid: '5511999999999@s.whatsapp.net' }),
		row({ display_name: 'Bob', whatsapp_jid: '5522888888888@s.whatsapp.net' }),
	]
	deepStrictEqual(searchTopics(rows, '999').map((r) => r.display_name), ['Alice'])
	strictEqual(searchTopics(rows, '99').length, 0)
})

Deno.test('prefix ranks before other name match', () => {
	const rows = [
		row({ display_name: 'Zoe Alice', whatsapp_jid: '1@s.whatsapp.net' }),
		row({ display_name: 'Alice', whatsapp_jid: '2@s.whatsapp.net' }),
	]
	deepStrictEqual(searchTopics(rows, 'alice').map((r) => r.display_name), ['Alice', 'Zoe Alice'])
})

Deno.test('result cap is 8', () => {
	const rows = Array.from(
		{ length: 12 },
		(_, i) => row({ display_name: `name${i}`, whatsapp_jid: `${i}@s.whatsapp.net` }),
	)
	strictEqual(searchTopics(rows, 'name').length, 8)
})

Deno.test('no match returns empty', () => {
	const rows = [row({ display_name: 'Alice', whatsapp_jid: '1@s.whatsapp.net' })]
	deepStrictEqual(searchTopics(rows, 'zzzz'), [])
})
