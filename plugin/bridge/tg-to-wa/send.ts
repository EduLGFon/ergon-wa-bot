// TG->WA outbound send helper.
// Resolves the destination chat's disappearing-message setting and attaches it
// to every bridge send. The socket is supplied by the caller, so this module
// never reaches for the live bot and tests can inject a stub sender plus a
// deterministic resolver. A failed lookup degrades to today's permanent send.
import { resolveEphemeralExpiration } from '@util/ephemeral.ts'

export type EphemeralResolver = (jid: str) => Promise<num | undefined>

export type EphemeralSendOptions = {
	quoted?: any
	ephemeralExpiration?: num
}

// Minimal socket surface: the caller passes bot.sock, tests pass a stub.
type EphemeralSender<T> = {
	sendMessage: (jid: str, content: any, options?: EphemeralSendOptions) => Promise<T>
}

let resolve: EphemeralResolver = resolveEphemeralExpiration

// Test seam: inject a resolver without touching the live socket cache.
// Production never calls this.
export function setEphemeralSendResolver(next: EphemeralResolver | null): void {
	resolve = next ?? resolveEphemeralExpiration
}

// sendWithEphemeral: attach the chat expiration only when it is known and
// positive. The option key is deleted rather than passed as undefined, so
// Baileys sees exactly the same shape as before for non-ephemeral chats.
export async function sendWithEphemeral<T>(
	sender: EphemeralSender<T>,
	jid: str,
	content: any,
	quoted?: any,
): Promise<T> {
	const options: EphemeralSendOptions = { quoted, ephemeralExpiration: undefined }
	if (!quoted) delete options.quoted
	let expiration: num | undefined
	try {
		expiration = await resolve(jid)
	} catch {
		// A failed lookup must not drop the relay message.
		expiration = undefined
	}
	if (expiration === undefined || expiration <= 0) delete options.ephemeralExpiration
	else options.ephemeralExpiration = expiration
	return await sender.sendMessage(jid, content, options)
}
