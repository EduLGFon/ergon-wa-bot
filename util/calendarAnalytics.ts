// calendarAnalytics - classify calendar events with 7-day lookahead, holidays and shared formatters
import { areDuplicateActivities, CalendarEvent } from '@plugin/calendarParser.ts'

export interface UpcomingCalendarEvent {
	event: CalendarEvent
	dateKey: string
	dateLabel: string
	daysUntil: number
	kind: 'start' | 'end' | 'single'
}

export interface CalendarHoliday {
	event: CalendarEvent
	dateKey: string
	dateLabel: string
	daysUntil: number
}

export interface ClassifiedCalendar {
	hasEvents: boolean
	hasNewEventsToday: boolean
	newStudentEvents: CalendarEvent[]
	newOtherEvents: CalendarEvent[]
	endingTodayEvents: CalendarEvent[]
	ongoingStudentEvents: CalendarEvent[]
	ongoingOtherEvents: CalendarEvent[]
	otherEvents: CalendarEvent[]
	upcomingEvents: UpcomingCalendarEvent[]
	holidays: CalendarHoliday[]
	rawFormattedBlock: string
	summaryText: string
	referenceDate?: Date
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']

export function formatWeekdayDate(date: Date): string {
	const dd = String(date.getDate()).padStart(2, '0')
	const mm = String(date.getMonth() + 1).padStart(2, '0')
	return `${WEEKDAYS[date.getDay()]}, ${dd}/${mm}`
}

export function formatWeekdayFullDate(date: Date): string {
	const dd = String(date.getDate()).padStart(2, '0')
	const mm = String(date.getMonth() + 1).padStart(2, '0')
	const yyyy = date.getFullYear()
	return `${WEEKDAYS[date.getDay()]}, ${dd}/${mm}/${yyyy}`
}

export function formatRelativeDays(days: number): string {
	if (days <= 0) return 'hoje'
	if (days === 1) return 'amanhã'
	return `em ${days} dias`
}

export function parseDateKey(key: string): Date | null {
	const m = key.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
	if (!m) return null
	const d = Number(m[1])
	const mo = Number(m[2])
	const y = Number(m[3])
	const date = new Date(y, mo - 1, d)
	if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null
	return date
}

function deduplicateEvents(list: CalendarEvent[]): CalendarEvent[] {
	const result: CalendarEvent[] = []
	for (const ev of list) {
		const existingIndex = result.findIndex((e) =>
			areDuplicateActivities(e.atividade, ev.atividade)
		)
		if (existingIndex !== -1) {
			const existing = result[existingIndex]
			if (!existing.dateRange && ev.dateRange) existing.dateRange = ev.dateRange
			if (!existing.grupo && ev.grupo) existing.grupo = ev.grupo
			if (!existing.responsavel && ev.responsavel) existing.responsavel = ev.responsavel
			if (
				ev.atividade.length > existing.atividade.length &&
				!existing.atividade.includes('...')
			) {
				existing.atividade = ev.atividade
			}
		} else {
			result.push({ ...ev })
		}
	}
	return result
}

function getEndDate(dateRange: string): string {
	const parts = dateRange.split(/\s+a\s+/)
	if (parts.length > 1) return parts[parts.length - 1].trim()
	return dateRange.trim()
}

function holidayRegex(): RegExp {
	return /feriado|recesso|ponto facultativo|sem aula|não haverá aula|nao haverá aula|nao havera aula/i
}

function daysBetween(a: Date, b: Date): number {
	const ms = b.getTime() - a.getTime()
	return Math.round(ms / (24 * 60 * 60 * 1000))
}

function endDaysFor(ev: CalendarEvent, now: Date, upcoming: UpcomingCalendarEvent[]): number {
	const up = upcoming.find((u) =>
		u.kind === 'end' && areDuplicateActivities(u.event.atividade, ev.atividade)
	)
	if (up) return up.daysUntil
	if (!ev.dateRange) return 0
	const endStr = getEndDate(ev.dateRange)
	const m = endStr.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/)
	if (!m) return 0
	const d = Number(m[1])
	const mo = Number(m[2])
	const y = m[3] ? Number(m[3]) : now.getFullYear()
	const endDate = new Date(y, mo - 1, d)
	const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
	if (endDate < todayMidnight) endDate.setFullYear(endDate.getFullYear() + 1)
	return daysBetween(todayMidnight, endDate)
}

export function analyzeCalendarEvents(
	events: Record<string, CalendarEvent[]>,
	currentDate: Date = new Date(),
	lookaheadDays: number = 7,
): ClassifiedCalendar {
	const pad2 = (n: number) => (n < 10 ? '0' + n : n.toString())

	const todayKey = `${pad2(currentDate.getDate())}/${
		pad2(currentDate.getMonth() + 1)
	}/${currentDate.getFullYear()}`

	const yDate = new Date(currentDate)
	yDate.setDate(yDate.getDate() - 1)
	const yesterdayKey = `${pad2(yDate.getDate())}/${
		pad2(yDate.getMonth() + 1)
	}/${yDate.getFullYear()}`

	const tDate = new Date(currentDate)
	tDate.setDate(tDate.getDate() + 1)
	const tomorrowKey = `${pad2(tDate.getDate())}/${
		pad2(tDate.getMonth() + 1)
	}/${tDate.getFullYear()}`

	const todayEvents = deduplicateEvents(events[todayKey] || [])
	const yesterdayEvents = deduplicateEvents(events[yesterdayKey] || [])
	const tomorrowEvents = deduplicateEvents(events[tomorrowKey] || [])

	const newStudentEvents: CalendarEvent[] = []
	const newOtherEvents: CalendarEvent[] = []
	const endingTodayEvents: CalendarEvent[] = []
	const ongoingStudentEvents: CalendarEvent[] = []
	const ongoingOtherEvents: CalendarEvent[] = []
	const otherEvents: CalendarEvent[] = []

	for (const e of todayEvents) {
		const resp = (e.responsavel || '').trim().toLowerCase()
		const isStudent = resp.includes('estudante')

		const isNew = !yesterdayEvents.some((y) => areDuplicateActivities(y.atividade, e.atividade))
		const isEnding = !tomorrowEvents.some((t) =>
			areDuplicateActivities(t.atividade, e.atividade)
		)

		if (isEnding) endingTodayEvents.push(e)

		if (isStudent) {
			if (isNew) newStudentEvents.push(e)
			else if (!isEnding) ongoingStudentEvents.push(e)
		} else {
			if (isNew) newOtherEvents.push(e)
			else if (!isEnding) ongoingOtherEvents.push(e)
			if (!isEnding) otherEvents.push(e)
		}
	}

	const hasNewEventsToday = newStudentEvents.length > 0 || newOtherEvents.length > 0

	// Upcoming: tomorrow..+lookahead
	const dayEventsAt = (offset: number): CalendarEvent[] => {
		const d = new Date(currentDate)
		d.setDate(d.getDate() + offset)
		const key = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`
		return deduplicateEvents(events[key] || [])
	}

	const upcomingEvents: UpcomingCalendarEvent[] = []
	for (let offset = 1; offset <= lookaheadDays; offset++) {
		const d = new Date(currentDate)
		d.setDate(d.getDate() + offset)
		const key = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`
		const evs = dayEventsAt(offset)
		for (const e of evs) {
			if (todayEvents.some((t) => areDuplicateActivities(t.atividade, e.atividade))) continue
			const prevHas = dayEventsAt(offset - 1).some((p) =>
				areDuplicateActivities(p.atividade, e.atividade)
			)
			let nextHas = false
			let nextKnown = false
			if (offset + 1 <= lookaheadDays) {
				nextHas = dayEventsAt(offset + 1).some((n) =>
					areDuplicateActivities(n.atividade, e.atividade)
				)
				nextKnown = true
			} else if (e.dateRange) {
				const endStr = getEndDate(e.dateRange)
				const m = endStr.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/)
				if (m) {
					const ed = Number(m[1])
					const emo = Number(m[2])
					const ey = m[3] ? Number(m[3]) : currentDate.getFullYear()
					const endDate = new Date(ey, emo - 1, ed)
					const curDate = new Date(currentDate)
					curDate.setDate(curDate.getDate() + offset)
					if (endDate.getTime() === curDate.getTime()) {
						nextHas = false
						nextKnown = true
					} else if (endDate > curDate) {
						nextHas = true
						nextKnown = true
					}
				}
			}
			if (!nextKnown) {
				nextHas = prevHas
			}
			let kind: 'start' | 'end' | 'single'
			if (prevHas && !nextHas) kind = 'end'
			else if (!prevHas && nextHas) kind = 'start'
			else if (!prevHas && !nextHas) kind = 'single'
			else continue
			upcomingEvents.push({
				event: e,
				dateKey: key,
				dateLabel: formatWeekdayDate(d),
				daysUntil: offset,
				kind,
			})
		}
	}

	// Holidays: today..+lookahead
	const holidays: CalendarHoliday[] = []
	const re = holidayRegex()
	for (let offset = 0; offset <= lookaheadDays; offset++) {
		const d = new Date(currentDate)
		d.setDate(d.getDate() + offset)
		const key = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`
		const evs = deduplicateEvents(events[key] || [])
		for (const e of evs) {
			if (re.test(e.atividade)) {
				holidays.push({
					event: e,
					dateKey: key,
					dateLabel: formatWeekdayDate(d),
					daysUntil: offset,
				})
			}
		}
	}

	// rawFormattedBlock
	let rawFormattedBlock = ''
	if (todayEvents.length > 0) {
		rawFormattedBlock = `🎓 *Calendário Acadêmico:*\n`
		const eventsByPeriod: Record<string, CalendarEvent[]> = {}
		for (const e of todayEvents) {
			const p = e.periodo || 'GERAL'
			if (!eventsByPeriod[p]) eventsByPeriod[p] = []
			eventsByPeriod[p].push(e)
		}
		for (const p in eventsByPeriod) {
			rawFormattedBlock += `\n*[${p}]*\n`
			eventsByPeriod[p].sort((a, b) => {
				const rA = (a.responsavel || '').trim().toLowerCase()
				const rB = (b.responsavel || '').trim().toLowerCase()
				const getScore = (r: string) => {
					if (r.includes('estudante')) return 1
					if (r.includes('professor')) return 3
					return 4
				}
				return getScore(rA) - getScore(rB)
			})
			for (const e of eventsByPeriod[p]) {
				let prefix = ''
				if (e.grupo || e.responsavel) {
					const g = e.grupo ? e.grupo : ''
					const r = e.responsavel ? ` (${e.responsavel})` : ''
					prefix = `${g}${r}: `
				}
				let range = ''
				if (e.dateRange) range = ` (${e.dateRange})`
				const eventLine = `${prefix}${e.atividade}${range}`
				const resp = (e.responsavel || '').trim().toLowerCase()
				const isEstudante = resp.includes('estudante')
				if (isEstudante) rawFormattedBlock += ` 🚨 *${eventLine}*\n`
				else rawFormattedBlock += ` 🔸 ${eventLine}\n`
			}
		}
		rawFormattedBlock = rawFormattedBlock.trimEnd()
	}

	const hasEvents = todayEvents.length > 0 || upcomingEvents.length > 0 || holidays.length > 0

	return {
		hasEvents,
		hasNewEventsToday,
		newStudentEvents,
		newOtherEvents,
		endingTodayEvents,
		ongoingStudentEvents,
		ongoingOtherEvents,
		otherEvents,
		upcomingEvents,
		holidays,
		rawFormattedBlock,
		summaryText: '',
		referenceDate: new Date(currentDate),
	}
}

export function formatCalendarBlock(
	calendar: ClassifiedCalendar | null,
	opts?: { updatedAt?: string; stale?: boolean },
): string[] {
	if (!calendar) return []
	const refDate = calendar.referenceDate ? new Date(calendar.referenceDate) : new Date()
	const lines: string[] = ['🎓 *Calendário*']
	let hasGroup = false

	// Holidays
	for (const h of calendar.holidays) {
		if (h.daysUntil === 0) lines.push(`   🛑 *Feriado hoje:* ${h.event.atividade}`)
		else lines.push(`   🛑 *Feriado:* ${h.dateLabel} - ${h.event.atividade}`)
		hasGroup = true
	}

	const holidayActivities = calendar.holidays.map((h) => h.event.atividade)
	const isHolidayActivity = (atividade: string): boolean =>
		holidayRegex().test(atividade) ||
		holidayActivities.some((h) => areDuplicateActivities(h, atividade))

	// New today (exclude holiday-matched activities)
	const newToday = [...calendar.newStudentEvents, ...calendar.newOtherEvents].filter(
		(e) => !isHolidayActivity(e.atividade),
	)
	for (const e of newToday) {
		const resp = e.responsavel ? ` _(${e.responsavel})_` : ''
		lines.push(`   🔔 *Novo hoje:* ${e.atividade}${resp}`)
		hasGroup = true
	}

	// Ending today (exclude holiday-matched activities)
	const endingToday = calendar.endingTodayEvents.filter((e) => !isHolidayActivity(e.atividade))
	for (const e of endingToday) {
		const resp = e.responsavel ? ` _(${e.responsavel})_` : ''
		lines.push(`   🚨 *Termina hoje:* ${e.atividade}${resp}`)
		hasGroup = true
	}

	// Ongoing (exclude holiday-matched activities)
	const ongoing = [...calendar.ongoingStudentEvents, ...calendar.ongoingOtherEvents].filter(
		(e) => !isHolidayActivity(e.atividade),
	)
	for (const e of ongoing) {
		if (e.dateRange) {
			const end = getEndDate(e.dateRange)
			const n = endDaysFor(e, refDate, calendar.upcomingEvents)
			lines.push(
				`   📌 *Em andamento:* ${e.atividade} _(até ${end}, ${formatRelativeDays(n)})_`,
			)
		} else {
			lines.push(`   📌 *Em andamento:* ${e.atividade} _(em andamento)_`)
		}
		hasGroup = true
	}

	const todayHolidayCount = calendar.holidays.filter((h) => h.daysUntil === 0).length
	const todayItems = newToday.length + endingToday.length + ongoing.length + todayHolidayCount
	if (todayItems === 0 && calendar.upcomingEvents.length > 0) {
		const first = calendar.upcomingEvents[0]
		const rel = formatRelativeDays(first.daysUntil)
		lines.push(`   ⏭️ *Próximo prazo:* ${first.event.atividade} (${first.dateLabel}, ${rel})`)
		hasGroup = true
	}

	// Próximos 7 dias
	const shownFirst = todayItems === 0 && calendar.upcomingEvents.length > 0
	const skipActivity = shownFirst ? calendar.upcomingEvents[0].event.atividade : null
	const upcomingLines = calendar.upcomingEvents
		.filter((u) =>
			skipActivity === null || !areDuplicateActivities(u.event.atividade, skipActivity)
		)
		.slice(0, 8)
	if (upcomingLines.length > 0) {
		lines.push('   ⏭️ *Próximos 7 dias*')
		for (const u of upcomingLines) {
			const resp = u.event.responsavel ? ` _(${u.event.responsavel})_` : ''
			lines.push(`      ${u.dateLabel} - ${u.event.atividade}${resp}`)
		}
		hasGroup = true
	}

	if (!hasGroup) return []

	if (opts?.stale && opts?.updatedAt) {
		lines.push(`   ⚠️ *Cache de ${opts.updatedAt}* - atualização de domingo falhou`)
	} else if (opts?.updatedAt) {
		lines.push(`   🔄 Atualizado ${opts.updatedAt}`)
	}

	return lines
}

export function formatCalendarDetail(calendar: ClassifiedCalendar | null): string[] {
	if (!calendar || !calendar.rawFormattedBlock) return ['Nada agendado para hoje.']
	return calendar.rawFormattedBlock.split('\n')
}
