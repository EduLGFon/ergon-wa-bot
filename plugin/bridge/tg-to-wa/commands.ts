// Telegram command handlers - topic admin commands.
// All tg.command registrations - message handlers stay in facade.
import { chunkTgBody } from '../wa-to-tg/chunk.ts'
import type { BridgeDB } from '../db.ts'
import { Bot } from 'grammy'

export type TgCall = <T>(
	fn: () => Promise<T>,
	label?: string,
	chatId?: string | number,
) => Promise<T>
export type InSupergroup = (ctx: { chat?: { id?: string | number } }) => boolean

export function registerTgCommands(
	tg: Bot,
	db: BridgeDB,
	inSupergroup: InSupergroup,
	tgCall: TgCall,
): void {
	tg.command('start', async (ctx) => {
		if (!inSupergroup(ctx)) return
		await ctx.reply(
			'WhatsApp bridge is active. Each WhatsApp chat mirrors to its own topic.\n/find <name or number> - jump to a topic',
		)
	})

	tg.command('help', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const help = [
			'WhatsApp bridge commands:',
			'/start - show this intro',
			'/id - print this supergroup id',
			'/topics - list active bridged chats',
			'/find <name or number> - jump to a topic',
			'/new <phone> [name] - bridge a new chat',
			'/archive (or /close) - archive this chat',
			'/reopen - reopen an archived chat',
			'/mute /unmute - pause/resume relay',
			'/group - open member chat picker',
			'/personal /business - move chat to a bucket',
		].join('\n')
		await ctx.reply(help)
	})

	tg.command('id', async (ctx) => {
		await ctx.reply(
			`Supergroup ID: \`${ctx.chat.id}\`\nSet it as TELEGRAM_SUPERGROUP_PERSONAL or TELEGRAM_SUPERGROUP_BUSINESS in conf/.env.`,
			{ parse_mode: 'Markdown' },
		)
	})

	tg.command('topics', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const chatId = String(ctx.chat.id)
		const topicId = (ctx.msg as any)?.message_thread_id as number | undefined
		const topics = db.getAllActive()
		const lines = topics.map((t) =>
			`${t.display_name} (${t.whatsapp_jid}) -> topic #${t.telegram_topic_id} [${t.bucket}]`
		)
		const body = lines.join('\n') || 'No active topics yet.'
		// 500+ mappings exceed Telegram's 4096-char sendMessage cap, which
		// used to fail the whole reply with 400: text is too long. Chunk
		// through the flood queue so the list always lands.
		for (const chunk of chunkTgBody(body, [])) {
			await tgCall(
				() =>
					ctx.api.sendMessage(
						chatId,
						chunk.body,
						topicId ? { message_thread_id: topicId } : {},
					),
				'topics',
				chatId,
			)
		}
	})

	tg.command('archive', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const topicId = (ctx.msg as any)?.message_thread_id
		if (!topicId) return
		const mapping = db.getByTopic(String(ctx.chat.id), topicId)
		if (mapping) {
			db.archive(mapping.whatsapp_jid)
			await ctx.reply(`Archived bridge for ${mapping.display_name} (mapping kept)`)
		}
	})

	// Alias kept for backwards compatibility.
	tg.command('close', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const topicId = (ctx.msg as any)?.message_thread_id
		if (!topicId) return
		const mapping = db.getByTopic(String(ctx.chat.id), topicId)
		if (mapping) {
			db.archive(mapping.whatsapp_jid)
			await ctx.reply(`Closed bridge for ${mapping.display_name} (mapping kept)`)
		}
	})

	tg.command('reopen', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const topicId = (ctx.msg as any)?.message_thread_id
		if (!topicId) return
		const all = db.getAll().find((t) =>
			t.telegram_topic_id === topicId && String(t.telegram_chat_id) === String(ctx.chat.id)
		)
		if (all) {
			db.unarchive(all.whatsapp_jid)
			await ctx.reply(`Reopened bridge for ${all.display_name}`)
		}
	})

	// Per-chat mute: /mute stops relay in both directions for this topic
	// (mapping kept, history untouched); /unmute resumes.
	tg.command('mute', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const topicId = (ctx.msg as any)?.message_thread_id
		if (!topicId) return
		const mapping = db.getByTopic(String(ctx.chat.id), topicId)
		if (mapping) {
			db.setMuted(mapping.whatsapp_jid, true)
			await ctx.reply(`Muted ${mapping.display_name} - nothing relays until /unmute.`)
		}
	})

	tg.command('unmute', async (ctx) => {
		if (!inSupergroup(ctx)) return
		const topicId = (ctx.msg as any)?.message_thread_id
		if (!topicId) return
		// Muted mappings are still returned by getByTopic (only archived
		// ones are filtered), so this resolves the same row /mute set.
		const mapping = db.getByTopic(String(ctx.chat.id), topicId)
		if (mapping) {
			db.setMuted(mapping.whatsapp_jid, false)
			await ctx.reply(`Unmuted ${mapping.display_name} - relay resumed.`)
		}
	})
}
