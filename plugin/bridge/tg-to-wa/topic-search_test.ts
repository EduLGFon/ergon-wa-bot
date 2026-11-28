// Tests for the pure topic matcher used by /find.
import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import {
	bumpAlreadyBridged,
	bumpTopic,
	type MappingRow,
	registerTopicSearch,
	searchTopics,
} from './topic-search.ts'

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

// --- behavioral tests ---

function makeTg() {
	const sent: unknown[] = []
	const edited: unknown[] = []
	const commands = new Map<string, (ctx: any) => Promise<void>>()
	const callbacks: { re: RegExp; fn: (ctx: any) => Promise<void> }[] = []
	const tg = {
		command: (name: string, fn: (ctx: any) => Promise<void>) => {
			commands.set(name, fn)
		},
		callbackQuery: (re: RegExp, fn: (ctx: any) => Promise<void>) => {
			callbacks.push({ re, fn })
		},
		api: {
			sendMessage: (...args: unknown[]) => {
				sent.push(args)
				return { message_id: 99 }
			},
			editMessageText: (...args: unknown[]) => {
				edited.push(args)
				return true
			},
		},
	} as unknown
	return { tg, commands, callbacks, sent, edited }
}

function makeDb(rows: MappingRow[]) {
	return { getAllActive: () => rows } as unknown
}

function makeTgCall(record: { label?: string; chatId?: unknown }[]) {
	return (async (fn: () => Promise<unknown>, label?: string, chatId?: string | number) => {
		record.push({ label, chatId })
		return await fn()
	}) as unknown
}

Deno.test('bumpTopic uses row chat id and thread id through tgCall', async () => {
	const sent: unknown[] = []
	const calls: { label?: string; chatId?: unknown }[] = []
	const tg = {
		api: {
			sendMessage: (...args: unknown[]) => {
				sent.push(args)
				return {}
			},
		},
	} as unknown
	const tgCall = makeTgCall(calls) as (
		fn: () => Promise<unknown>,
		label?: string,
		chatId?: string | number,
	) => Promise<unknown>
	const r = row({
		display_name: 'Alice',
		whatsapp_jid: '1@s.whatsapp.net',
		telegram_chat_id: '99',
		telegram_topic_id: 42,
	})
	await bumpTopic(tg as any, tgCall as any, r, 'fallback')
	strictEqual(calls.length, 1)
	strictEqual(calls[0].label, 'send')
	strictEqual(calls[0].chatId, '99')
	deepStrictEqual(sent[0], ['99', '🔎 Alice - brought to top.', { message_thread_id: 42 }])
})

Deno.test('bumpTopic falls back to provided chat id when row chat id empty', async () => {
	const sent: unknown[] = []
	const calls: { label?: string; chatId?: unknown }[] = []
	const tg = {
		api: {
			sendMessage: (...args: unknown[]) => {
				sent.push(args)
				return {}
			},
		},
	} as unknown
	const tgCall = makeTgCall(calls) as any
	const r = row({
		display_name: 'Bob',
		whatsapp_jid: '2@s.whatsapp.net',
		telegram_chat_id: '',
		telegram_topic_id: 7,
	})
	await bumpTopic(tg as any, tgCall, r, '77')
	strictEqual(calls[0].chatId, '77')
	strictEqual((sent[0] as unknown[])[0], '77')
})

Deno.test('/find one match replies before bump; no duplicate when invoking topic', async () => {
	const { tg, commands, sent } = makeTg()
	const rows = [
		row({
			display_name: 'Alice',
			whatsapp_jid: '1@s.whatsapp.net',
			telegram_topic_id: 5,
			telegram_chat_id: '1',
		}),
	]
	const db = makeDb(rows)
	const tgCallCalls: { label?: string; chatId?: unknown }[] = []
	const tgCall = makeTgCall(tgCallCalls)
	const events: string[] = []
	registerTopicSearch(tg as any, db as any, tgCall as any, () => true)
	const handler = commands.get('find')!
	const ctx = {
		chat: { id: 1 },
		msg: { message_thread_id: 99 },
		match: 'alice',
		reply: (_text: string) => {
			events.push('reply')
			return {}
		},
	} as any
	await handler(ctx)
	strictEqual(events[0], 'reply')
	strictEqual(sent.length, 1)
	// invoking topic case
	const ctx2 = {
		chat: { id: 1 },
		msg: { message_thread_id: 5 },
		match: 'alice',
		reply: (_t: string) => {
			events.push('reply2')
			return {}
		},
	} as any
	const before = sent.length
	await handler(ctx2)
	strictEqual(sent.length, before)
})

Deno.test('/find several matches emits buttons; callback answers once and bumps', async () => {
	const { tg, commands, callbacks, sent } = makeTg()
	const rows = [
		row({
			display_name: 'Alice',
			whatsapp_jid: '1@s.whatsapp.net',
			telegram_topic_id: 5,
			telegram_chat_id: '1',
		}),
		row({
			display_name: 'Alicia',
			whatsapp_jid: '2@s.whatsapp.net',
			telegram_topic_id: 6,
			telegram_chat_id: '1',
		}),
	]
	const db = makeDb(rows)
	const tgCallCalls: { label?: string; chatId?: unknown }[] = []
	const tgCall = makeTgCall(tgCallCalls)
	registerTopicSearch(tg as any, db as any, tgCall as any, () => true)
	const handler = commands.get('find')!
	const replies: { text: string; extra?: any }[] = []
	const ctx = {
		chat: { id: 1 },
		msg: { message_thread_id: 99 },
		match: 'ali',
		reply: (text: string, extra?: any) => {
			replies.push({ text, extra })
			return {}
		},
	} as any
	await handler(ctx)
	strictEqual(replies.length, 1)
	const kb = replies[0].extra.reply_markup.inline_keyboard
	strictEqual(kb.length, 2)
	for (const r of kb) {
		strictEqual(r[0].callback_data.length < 64, true)
	}
	const cbData = kb[1][0].callback_data
	const cb = callbacks[0]
	const answers: unknown[] = []
	const bumpedBefore = sent.length
	const cbCtx = {
		chat: { id: 1 },
		callbackQuery: { data: cbData },
		answerCallbackQuery: (opts: unknown) => {
			answers.push(opts)
			return Promise.resolve(true)
		},
		from: { id: 1 },
	} as any
	await cb.fn(cbCtx)
	strictEqual(answers.length, 1)
	strictEqual(sent.length, bumpedBefore + 1)
})

Deno.test('expired or mismatched callback session answers once and never bumps', async () => {
	const { tg, callbacks, sent } = makeTg()
	const rows = [
		row({
			display_name: 'Alice',
			whatsapp_jid: '1@s.whatsapp.net',
			telegram_topic_id: 5,
			telegram_chat_id: '1',
		}),
	]
	const db = makeDb(rows)
	const tgCall = makeTgCall([])
	registerTopicSearch(tg as any, db as any, tgCall as any, () => true)
	const cb = callbacks[0]
	const before = sent.length
	const answers: unknown[] = []
	await cb.fn({
		chat: { id: 2 },
		callbackQuery: { data: 'ts:nope:0' },
		answerCallbackQuery: (opts: unknown) => {
			answers.push(opts)
			return Promise.resolve(true)
		},
		from: { id: 1 },
	} as any)
	strictEqual(answers.length, 1)
	strictEqual(sent.length, before)
})

Deno.test('no-match and empty-query replies do not bump', async () => {
	const { tg, commands, sent } = makeTg()
	const rows = [row({ display_name: 'Alice', whatsapp_jid: '1@s.whatsapp.net' })]
	const db = makeDb(rows)
	const tgCall = makeTgCall([])
	registerTopicSearch(tg as any, db as any, tgCall as any, () => true)
	const handler = commands.get('find')!
	const replies: string[] = []
	const ctxEmpty = {
		chat: { id: 1 },
		msg: { message_thread_id: 1 },
		match: '   ',
		reply: (t: string) => {
			replies.push(t)
			return {}
		},
	} as any
	await handler(ctxEmpty)
	const ctxNo = {
		chat: { id: 1 },
		msg: { message_thread_id: 1 },
		match: 'zzzz',
		reply: (t: string) => {
			replies.push(t)
			return {}
		},
	} as any
	await handler(ctxNo)
	strictEqual(sent.length, 0)
})

Deno.test('bumpAlreadyBridged bumps and edits menu message', async () => {
	const { tg, edited } = makeTg()
	const calls: { label?: string; chatId?: unknown }[] = []
	const tgCall = makeTgCall(calls)
	const r = row({
		display_name: 'Alice',
		whatsapp_jid: '1@s.whatsapp.net',
		telegram_topic_id: 5,
		telegram_chat_id: '99',
	})
	await bumpAlreadyBridged(tg as any, tgCall as any, r, '1', 77)
	strictEqual(calls.length, 1)
	strictEqual(calls[0].chatId, '99')
	strictEqual(edited.length, 1)
	deepStrictEqual(edited[0], ['1', 77, '✅ Already bridged in topic #5 - bumped to top.'])
})
