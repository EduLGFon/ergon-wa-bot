// Telegram topic search - find a bridged topic by name/phone/JID and bump it.
//
// `/find` (alias `/search`) posts a non-relayed bot message in the matched
// topic so Telegram moves it to the top of the supergroup's topic list. The
// bump goes through tgCall with the target chat id so the right rate lane is
// used. Multi-match results expose one inline button per match.
import type { BridgeDB, MappingRow } from '../db.ts'
import type { TgCall } from './commands.ts'
import type { Bot } from 'grammy'

export type { MappingRow }

const RESULT_CAP = 8
const SESSION_TTL_MS = 5 * 60_000
const MAX_SESSIONS = 100

interface SearchSession {
	tok: string
	rows: MappingRow[]
	chatId: string
	topicId: number | undefined
	at: number
}

const sessions = new Map<string, SearchSession>()

function rememberSession(s: SearchSession): void {
	s.at = Date.now()
	sessions.set(s.tok, s)
	if (sessions.size <= MAX_SESSIONS) return
	let oldest: string | null = null
	let oldestAt = Infinity
	for (const [k, v] of sessions) {
		if (v.at < oldestAt) {
			oldestAt = v.at
			oldest = k
		}
	}
	if (oldest) sessions.delete(oldest)
}

function takeSession(tok: string): SearchSession | null {
	const s = sessions.get(tok)
	if (!s || Date.now() - s.at > SESSION_TTL_MS) {
		if (s) sessions.delete(tok)
		return null
	}
	return s
}

function freshTok(): string {
	let tok = ''
	do {
		tok = Math.random().toString(36).slice(2, 8)
	} while (sessions.has(tok))
	return tok
}

function normalize(s: string): string {
	return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function localDigits(jid: string): string {
	return (jid.split('@')[0] || '').split(':')[0].replace(/\D/g, '')
}

// Pure matcher: returns ranked, capped matches for a query over active rows.
export function searchTopics(rows: MappingRow[], query: string): MappingRow[] {
	const q = query.trim()
	if (!q) return []
	const qn = normalize(q)
	const qDigits = q.replace(/\D/g, '')
	const ranked: { row: MappingRow; rank: number; key: string }[] = []
	for (const row of rows) {
		const name = normalize(row.display_name)
		const nameHit = qn.length > 0 && name.includes(qn)
		const prefix = qn.length > 0 && name.startsWith(qn)
		const digitHit = qDigits.length >= 3 && localDigits(row.whatsapp_jid).includes(qDigits)
		if (!nameHit && !digitHit) continue
		const rank = prefix ? 0 : nameHit ? 1 : 2
		ranked.push({ row, rank, key: name })
	}
	ranked.sort((a, b) =>
		a.rank - b.rank || a.key.localeCompare(b.key) ||
		a.row.whatsapp_jid.localeCompare(b.row.whatsapp_jid)
	)
	return ranked.slice(0, RESULT_CAP).map((r) => r.row)
}

export async function bumpTopic(
	tg: Bot,
	tgCall: TgCall,
	row: MappingRow,
	fallbackChatId?: string,
): Promise<void> {
	const chatId = row.telegram_chat_id || fallbackChatId || ''
	const body = `🔎 ${row.display_name} - brought to top.`
	await tgCall(
		() => tg.api.sendMessage(chatId, body, { message_thread_id: row.telegram_topic_id }),
		'send',
		chatId,
	)
}

export async function bumpAlreadyBridged(
	tg: Bot,
	tgCall: TgCall,
	row: MappingRow,
	chatId: string,
	msgId: number,
): Promise<void> {
	await bumpTopic(tg, tgCall, row, chatId)
	try {
		await tg.api.editMessageText(
			chatId,
			msgId,
			`✅ Already bridged in topic #${row.telegram_topic_id} - bumped to top.`,
		)
	} catch {
		// Menu already gone - nothing left to edit.
	}
}

function btn(label: string, data: string): { text: string; callback_data: string } {
	return { text: label, callback_data: data }
}

export function registerTopicSearch(
	tg: Bot,
	db: BridgeDB,
	tgCall: TgCall,
	inSupergroup: (ctx: { chat?: { id?: string | number } }) => boolean,
): void {
	const handle = async (ctx: any): Promise<void> => {
		if (!inSupergroup(ctx)) return
		const chatId = String(ctx.chat.id)
		const topicId = (ctx.msg as any)?.message_thread_id as number | undefined
		const query = String(ctx.match ?? '').trim()
		if (!query) {
			await ctx.reply('Usage: /find <name or number>')
			return
		}
		const rows = searchTopics(db.getAllActive(), query)
		if (rows.length === 0) {
			await ctx.reply('No matching topics.')
			return
		}
		if (rows.length === 1) {
			const row = rows[0]
			const sameTopic = topicId !== undefined &&
				row.telegram_topic_id === topicId &&
				String(row.telegram_chat_id || chatId) === chatId
			await ctx.reply(`Found: ${row.display_name} (topic #${row.telegram_topic_id})`)
			if (!sameTopic) await bumpTopic(tg, tgCall, row, chatId)
			return
		}
		const lines = rows.map((r, i) =>
			`${i + 1}. ${r.display_name} [${r.bucket}] topic #${r.telegram_topic_id}`
		).join('\n')
		const tok = freshTok()
		rememberSession({ tok, rows, chatId, topicId, at: Date.now() })
		const keyboard = rows.map((r, i) => [btn(r.display_name.slice(0, 24), `ts:${tok}:${i}`)])
		await ctx.reply(lines, { reply_markup: { inline_keyboard: keyboard } })
	}

	tg.command('find', handle)
	tg.command('search', handle)

	tg.callbackQuery(/^ts:/, async (ctx) => {
		try {
			const chatId = String(ctx.chat?.id ?? '')
			const data = String((ctx.callbackQuery as { data?: string })?.data || '')
			const parts = data.split(':')
			const sess = takeSession(parts[1] || '')
			if (!sess || sess.chatId !== chatId) {
				await ctx.answerCallbackQuery({ text: 'Search expired - run /find again.' }).catch(
					() => null,
				)
				return
			}
			const idx = Number(parts[2])
			const row = sess.rows[idx]
			if (!row) {
				await ctx.answerCallbackQuery({ text: 'Match not found.' }).catch(() => null)
				return
			}
			await ctx.answerCallbackQuery({ text: 'Bumped.' }).catch(() => null)
			await bumpTopic(tg, tgCall, row, sess.chatId).catch(() => null)
		} catch {
			await ctx.answerCallbackQuery({ text: 'Could not bump topic.' }).catch(() => null)
		}
	})
}
