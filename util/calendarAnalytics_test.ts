// calendarAnalytics_test - tests for calendar analytics classification and shared formatters
import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import {
	analyzeCalendarEvents,
	formatCalendarBlock,
	formatCalendarDetail,
	formatRelativeDays,
	formatWeekdayDate,
	formatWeekdayFullDate,
	parseDateKey,
} from './calendarAnalytics.ts'
import type { CalendarEvent } from '@plugin/calendarParser.ts'

function ev(partial: Partial<CalendarEvent>): CalendarEvent {
	return {
		periodo: 'GERAL',
		grupo: '',
		responsavel: '',
		atividade: '',
		...partial,
	}
}

Deno.test('parseDateKey valid/invalid', () => {
	const d = parseDateKey('07/12/2026')
	strictEqual(d?.getFullYear(), 2026)
	strictEqual(d?.getMonth(), 11)
	strictEqual(d?.getDate(), 7)
	strictEqual(parseDateKey('nope'), null)
	strictEqual(parseDateKey('31/02/2026'), null)
})

Deno.test('formatWeekdayDate / full', () => {
	const d = new Date(2026, 11, 7)
	strictEqual(formatWeekdayDate(d), 'seg, 07/12')
	strictEqual(formatWeekdayFullDate(d), 'seg, 07/12/2026')
})

Deno.test('formatRelativeDays', () => {
	strictEqual(formatRelativeDays(0), 'hoje')
	strictEqual(formatRelativeDays(1), 'amanhã')
	strictEqual(formatRelativeDays(4), 'em 4 dias')
})

Deno.test('newOtherEvents and ongoingOtherEvents', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'06/12/2026': [ev({ atividade: 'Antigo', responsavel: 'professor' })],
		'07/12/2026': [
			ev({ atividade: 'Antigo', responsavel: 'professor' }),
			ev({ atividade: 'NovoGeral', responsavel: 'coordenação' }),
		],
		'08/12/2026': [ev({ atividade: 'Antigo', responsavel: 'professor' })],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	strictEqual(c.newOtherEvents.length, 1)
	strictEqual(c.newOtherEvents[0].atividade, 'NovoGeral')
	strictEqual(c.ongoingOtherEvents.length, 1)
	strictEqual(c.ongoingOtherEvents[0].atividade, 'Antigo')
})

Deno.test('7-day lookahead start/end/single and excludes today', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'07/12/2026': [ev({ atividade: 'Hoje', responsavel: 'estudante' })],
		'08/12/2026': [
			ev({
				atividade: 'Range',
				responsavel: 'estudante',
				dateRange: '08/12/2026 a 10/12/2026',
			}),
		],
		'09/12/2026': [
			ev({
				atividade: 'Range',
				responsavel: 'estudante',
				dateRange: '08/12/2026 a 10/12/2026',
			}),
			ev({ atividade: 'Single', responsavel: 'professor' }),
		],
		'10/12/2026': [
			ev({
				atividade: 'Range',
				responsavel: 'estudante',
				dateRange: '08/12/2026 a 10/12/2026',
			}),
		],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	// today excluded from upcoming
	strictEqual(c.upcomingEvents.every((u) => u.event.atividade !== 'Hoje'), true)
	const rangeStart = c.upcomingEvents.find((u) =>
		u.kind === 'start' && u.event.atividade === 'Range'
	)
	const rangeEnd = c.upcomingEvents.find((u) => u.kind === 'end' && u.event.atividade === 'Range')
	const single = c.upcomingEvents.find((u) =>
		u.kind === 'single' && u.event.atividade === 'Single'
	)
	strictEqual(rangeStart?.daysUntil, 1)
	strictEqual(rangeEnd?.daysUntil, 3)
	strictEqual(single?.daysUntil, 2)
})

Deno.test('holiday regex variants', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'08/12/2026': [ev({ atividade: 'Feriado de Natal' })],
		'09/12/2026': [ev({ atividade: 'Recesso acadêmico' })],
		'10/12/2026': [ev({ atividade: 'Ponto facultativo' })],
		'11/12/2026': [ev({ atividade: 'Sem aula' })],
		'12/12/2026': [ev({ atividade: 'Não haverá aula' })],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	strictEqual(c.holidays.length, 5)
})

Deno.test('formatCalendarBlock groups and stale/updated', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'06/12/2026': [
			ev({
				atividade: 'Andamento',
				responsavel: 'estudante',
				dateRange: '06/12/2026 a 09/12/2026',
			}),
		],
		'07/12/2026': [
			ev({
				atividade: 'NovoEst',
				responsavel: 'estudante',
				dateRange: '07/12/2026 a 09/12/2026',
			}),
			ev({
				atividade: 'Andamento',
				responsavel: 'estudante',
				dateRange: '06/12/2026 a 09/12/2026',
			}),
			ev({ atividade: 'Termina', responsavel: 'professor' }),
		],
		'08/12/2026': [
			ev({ atividade: 'Futuro', responsavel: 'professor' }),
			ev({
				atividade: 'Andamento',
				responsavel: 'estudante',
				dateRange: '06/12/2026 a 09/12/2026',
			}),
		],
	}
	// make Termina ending today: not present tomorrow (already not in 08)
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c, { updatedAt: '07/12 10:00', stale: false })
	const text = lines.join('\n')
	strictEqual(lines[0], '🎓 *Calendário*')
	strictEqual(text.includes('🔔 *Novo hoje:* NovoEst'), true)
	strictEqual(text.includes('🚨 *Termina hoje:* Termina'), true)
	strictEqual(text.includes('📌 *Em andamento:* Andamento'), true)
	strictEqual(text.includes('⏭️ *Próximos 7 dias*'), true)
	strictEqual(text.includes('🔄 Atualizado 07/12 10:00'), true)

	const staleLines = formatCalendarBlock(c, { updatedAt: '07/12 10:00', stale: true })
	strictEqual(staleLines.some((l) => l.includes('⚠️ *Cache de 07/12 10:00*')), true)
})

Deno.test('formatCalendarBlock feriado hoje vs futuro', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'07/12/2026': [ev({ atividade: 'Feriado Hoje' })],
		'08/12/2026': [ev({ atividade: 'Feriado Amanha' })],
	}
	// mark as holiday via name
	events['07/12/2026'][0].atividade = 'Feriado Hoje'
	events['08/12/2026'][0].atividade = 'Recesso Amanha'
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c)
	strictEqual(lines.some((l) => l.includes('*Feriado hoje:* Feriado Hoje')), true)
	strictEqual(lines.some((l) => l.includes('*Feriado:* ter, 08/12 - Recesso Amanha')), true)
})

Deno.test('formatCalendarBlock cap upcoming 8 lines', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {}
	for (let i = 1; i <= 12; i++) {
		const d = new Date(now)
		d.setDate(d.getDate() + i)
		const key = `${String(d.getDate()).padStart(2, '0')}/${
			String(d.getMonth() + 1).padStart(2, '0')
		}/${d.getFullYear()}`
		events[key] = [ev({ atividade: `Evt${i}`, responsavel: 'professor' })]
	}
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c)
	// only 7 days window, so at most 7 upcoming items + header
	const upcomingItems = lines.filter((l) => /Evt\d/.test(l))
	strictEqual(upcomingItems.length <= 8, true)
})

Deno.test('formatCalendarBlock empty returns []', () => {
	const now = new Date(2026, 11, 7)
	const c = analyzeCalendarEvents({}, now, 7)
	const lines = formatCalendarBlock(c)
	deepStrictEqual(lines, [])
})

Deno.test('formatCalendarDetail', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'07/12/2026': [ev({ atividade: 'X', responsavel: 'estudante' })],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarDetail(c)
	strictEqual(lines.length > 0, true)
	const empty = formatCalendarDetail(null)
	deepStrictEqual(empty, ['Nada agendado para hoje.'])
})

Deno.test('próximo prazo when no today items', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'08/12/2026': [ev({ atividade: 'Futuro', responsavel: 'professor' })],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c)
	strictEqual(lines.some((l) => l.includes('*Próximo prazo:* Futuro')), true)
})

Deno.test('endDaysFor same-day end yields hoje', () => {
	const now = new Date(2026, 11, 7, 10, 0)
	const events: Record<string, CalendarEvent[]> = {
		'06/12/2026': [
			ev({
				atividade: 'Ong',
				responsavel: 'estudante',
				dateRange: '06/12/2026 a 07/12/2026',
			}),
		],
		'07/12/2026': [
			ev({
				atividade: 'Ong',
				responsavel: 'estudante',
				dateRange: '06/12/2026 a 07/12/2026',
			}),
		],
		'08/12/2026': [
			ev({
				atividade: 'Ong',
				responsavel: 'estudante',
				dateRange: '06/12/2026 a 07/12/2026',
			}),
		],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c)
	strictEqual(lines.some((l) => l.includes('📌 *Em andamento:* Ong') && l.includes('hoje')), true)
})

Deno.test('ongoing without dateRange renders em andamento', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'06/12/2026': [ev({ atividade: 'Ong', responsavel: 'estudante' })],
		'07/12/2026': [ev({ atividade: 'Ong', responsavel: 'estudante' })],
		'08/12/2026': [ev({ atividade: 'Ong', responsavel: 'estudante' })],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c)
	strictEqual(lines.some((l) => l.includes('📌 *Em andamento:* Ong _(em andamento)_')), true)
	strictEqual(lines.some((l) => l.includes('_(até , hoje)_')), false)
})

Deno.test('single-day holiday only holiday line', () => {
	const now = new Date(2026, 11, 7)
	const events: Record<string, CalendarEvent[]> = {
		'07/12/2026': [ev({ atividade: 'Feriado Hoje', responsavel: 'estudante' })],
	}
	const c = analyzeCalendarEvents(events, now, 7)
	const lines = formatCalendarBlock(c)
	strictEqual(lines.some((l) => l.includes('*Feriado hoje:* Feriado Hoje')), true)
	strictEqual(lines.some((l) => l.includes('*Novo hoje:* Feriado Hoje')), false)
	strictEqual(lines.some((l) => l.includes('*Termina hoje:* Feriado Hoje')), false)
})
