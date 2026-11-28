// send tests - ephemeral options on TG->WA bridge sends
//
// A stub sender captures the exact options while an injected resolver supplies
// the chat expiration, so these tests need no socket, network or timers.
import { sendWithEphemeral, setEphemeralSendResolver } from './send.ts'
import type { EphemeralSendOptions } from './send.ts'
import { deepStrictEqual, strictEqual } from 'node:assert/strict'

type Call = {
	jid: string
	content: unknown
	options: EphemeralSendOptions | undefined
}

function stubSender() {
	const calls: Call[] = []
	const result = { key: { id: 'TESTSEND' } }
	const sender = {
		sendMessage: (jid: string, content: unknown, options?: EphemeralSendOptions) => {
			calls.push({ jid, content, options })
			return Promise.resolve(result)
		},
	}
	return { calls, sender, result }
}

function withResolver<T>(
	resolve: (jid: string) => Promise<num | undefined>,
	fn: () => Promise<T>,
): Promise<T> {
	setEphemeralSendResolver(resolve)
	return fn().finally(() => setEphemeralSendResolver(null))
}

Deno.test('sendWithEphemeral: known expiration reaches the send options', () =>
	withResolver(() => Promise.resolve(86_400), async () => {
		const { calls, sender, result } = stubSender()
		const quoted = { key: { id: 'QUOTED' } }
		const content = { text: 'hello' }
		const got = await sendWithEphemeral(sender, '123@s.whatsapp.net', content, quoted)
		strictEqual(got, result, 'the send result must pass through')
		strictEqual(calls.length, 1)
		strictEqual(calls[0].jid, '123@s.whatsapp.net')
		strictEqual(calls[0].content, content)
		deepStrictEqual(calls[0].options, { quoted, ephemeralExpiration: 86_400 })
	}))

Deno.test('sendWithEphemeral: unknown expiration never passes an undefined key', () =>
	withResolver(() => Promise.resolve(undefined), async () => {
		const { calls, sender } = stubSender()
		const quoted = { key: { id: 'QUOTED2' } }
		await sendWithEphemeral(sender, '456@lid', { text: 'x' }, quoted)
		deepStrictEqual(calls[0].options, { quoted })
		strictEqual(
			'ephemeralExpiration' in (calls[0].options ?? {}),
			false,
			'the option key must be deleted, not set to undefined',
		)
	}))

Deno.test('sendWithEphemeral: quoted is omitted while expiration stays', () =>
	withResolver((jid) => {
		strictEqual(jid, '789@s.whatsapp.net', 'the resolver gets the destination jid')
		return Promise.resolve(1_200)
	}, async () => {
		const { calls, sender } = stubSender()
		await sendWithEphemeral(sender, '789@s.whatsapp.net', { text: 'x' })
		deepStrictEqual(calls[0].options, { ephemeralExpiration: 1_200 })
	}))

Deno.test('sendWithEphemeral: zero expiration means no ephemeral options', () =>
	withResolver(() => Promise.resolve(0), async () => {
		const { calls, sender } = stubSender()
		await sendWithEphemeral(sender, '321@s.whatsapp.net', { text: 'x' })
		deepStrictEqual(calls[0].options, {})
	}))

Deno.test('sendWithEphemeral: resolver rejection still sends without expiration', () =>
	withResolver(() => Promise.reject(new Error('lookup failed')), async () => {
		const { calls, sender } = stubSender()
		await sendWithEphemeral(sender, '654@s.whatsapp.net', { text: 'x' })
		strictEqual(calls.length, 1, 'the relay send must still happen')
		deepStrictEqual(calls[0].options, {})
	}))
