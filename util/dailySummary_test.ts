// dailySummary_test - deterministic fixtures for the daily bulletin and weekly digest
import { ok, strictEqual } from 'node:assert/strict'
import {
	generateDailySummary,
	generateWeeklyDigest,
	type WeeklyMenuDay,
} from '@util/dailySummary.ts'
import { analyzeCalendarEvents, formatWeekdayFullDate } from '@util/calendarAnalytics.ts'
import type { ClassifiedCalendar } from '@util/calendarAnalytics.ts'
import type { CalendarEvent } from '@plugin/calendarParser.ts'
import type { ParsedMenuResult } from '@util/menuParser.ts'
import type { WeatherDay, WeatherReport } from '@util/weather.ts'

const DATE = new Date(2026, 11, 7, 12) // segunda-feira, 07/12/2026
const TITLE = 'Boletim CEUNES'
const BANNED_PREFIX = 'Nada de novo'

function weatherDay(partial: Partial<WeatherDay> & { date: string }): WeatherDay {
	return {
		condition: 'Parcialmente nublado',
		emoji: '⛅',
		tempMin: 18,
		tempMax: 27,
		apparentMin: 17,
		apparentMax: 25,
		rainProb: 30,
		rainSumMm: 0.2,
		uvMax: 9,
		storm: false,
		...partial,
	}
}

function weatherReport(overrides: Partial<WeatherReport> = {}): WeatherReport {
	const days: WeatherDay[] = [
		weatherDay({ date: '2026-12-07', condition: 'Chuva leve', emoji: '🌦️', rainProb: 80 }),
		weatherDay({ date: '2026-12-08' }),
		weatherDay({
			date: '2026-12-09',
			condition: 'Céu limpo / Ensolarado',
			emoji: '☀️',
			rainProb: 10,
		}),
		weatherDay({
			date: '2026-12-10',
			condition: 'Chuva moderada',
			emoji: '🌧️',
			rainProb: 90,
		}),
		weatherDay({ date: '2026-12-11' }),
		weatherDay({
			date: '2026-12-12',
			condition: 'Predomínio de sol',
			emoji: '🌤️',
			rainProb: 20,
		}),
		weatherDay({ date: '2026-12-13' }),
	]
	return {
		today: days[0],
		days,
		windows: [
			{ label: 'manhã', startHour: 6, endHour: 12, rainProb: 10, rainMm: 0.2 },
			{ label: 'tarde', startHour: 12, endHour: 18, rainProb: 80, rainMm: 1.2 },
			{ label: 'noite', startHour: 18, endHour: 24, rainProb: 20, rainMm: 0 },
		],
		tip: 'Leve guarda-chuva! ☂️',
		formattedLine: '',
		...overrides,
	}
}

function menuFixture(): ParsedMenuResult {
	return {
		hasMenu: true,
		breakfast: {
			bread: 'pão com manteiga',
			milk: 'integral',
			coffee: 'cafe',
			fruit: 'Banana',
			juice: 'laranja',
			items: [],
			rawBlock: '',
		},
		lunch: {
			mainDish: 'feijoada',
			optionDish: 'quibe de abóbora',
			sideDish: 'arroz, feijão, couve',
			salads: 'alface e tomate',
			dessert: 'Laranja',
			juice: 'acerola',
			rawBlock: '',
		},
		dinner: {
			mainDish: 'frango ao molho',
			optionDish: 'peixe assado',
			sideDish: 'purê de batata',
			salads: 'repolho',
			dessert: 'Banana',
			juice: 'laranja',
			rawBlock: '',
		},
		rawFullText: '',
	}
}

function event(partial: Partial<CalendarEvent>): CalendarEvent {
	return {
		periodo: 'GERAL',
		grupo: '',
		responsavel: '',
		atividade: '',
		...partial,
	}
}

function calendarFixture(): ClassifiedCalendar {
	return analyzeCalendarEvents(
		{
			'06/12/2026': [
				event({
					atividade: 'Matrícula',
					responsavel: 'estudante',
					dateRange: '06/12/2026 a 09/12/2026',
				}),
			],
			'07/12/2026': [
				event({
					atividade: 'Matrícula',
					responsavel: 'estudante',
					dateRange: '06/12/2026 a 09/12/2026',
				}),
				event({ atividade: 'Palestra', responsavel: 'professor' }),
			],
			'08/12/2026': [
				event({
					atividade: 'Matrícula',
					responsavel: 'estudante',
					dateRange: '06/12/2026 a 09/12/2026',
				}),
				event({ atividade: 'Prazo TCC', responsavel: 'estudante' }),
			],
			'09/12/2026': [
				event({
					atividade: 'Matrícula',
					responsavel: 'estudante',
					dateRange: '06/12/2026 a 09/12/2026',
				}),
				event({ atividade: 'Feriado de Natal', responsavel: 'coordenação' }),
			],
		},
		DATE,
		7,
	)
}

function weekMenus(): WeeklyMenuDay[] {
	const menu = menuFixture()
	return [7, 8, 9, 10, 11].map((day, index) => ({
		date: new Date(2026, 11, day, 12),
		menu: index === 2 ? null : menu,
	}))
}

const DAILY_GOLDEN = `📡 *Boletim CEUNES* - *seg, 07/12/2026*

⚡ *Resumo do dia*
   • 🌧️ Chuva à tarde: 80% (1.2 mm)
   • 🍛 Almoço: feijoada _(opção: quibe de abóbora)_
   • ⏭️ Prazo TCC (ter, 08/12, amanhã)

🌦️ *Clima no campus:* Chuva leve
   • Sensação 17-25°C
   • Chuva: manhã 10% • tarde 80% (1.2 mm) • noite 20%
   • UV 9
   • Amanhã: sensação 17-25°C, chuva 30%
   • Fim de semana: sáb 18-27°C/20% • dom 18-27°C/30%

🍽️ *RU* (seg, 07/12)
   ☕ *Café* 7h-8h: 🍞 pão com manteiga, 🥛, ☕, Banana e suco de laranja
   🍛 *Almoço* 11h-13h30: feijoada _(Opção: quibe de abóbora)_
      ↳ arroz, feijão, couve
      ↳ Saladas: alface e tomate
      ↳ Laranja
      ↳ Suco de acerola
   🍲 *Jantar* 17h-19h: frango ao molho _(Opção: peixe assado)_
      ↳ purê de batata
      ↳ Saladas: repolho
      ↳ Banana
      ↳ Suco de laranja

🎓 *Calendário*
   🛑 *Feriado:* qua, 09/12 - Feriado de Natal
   🔔 *Novo hoje:* Palestra _(professor)_
   🚨 *Termina hoje:* Palestra _(professor)_
   📌 *Em andamento:* Matrícula _(até 09/12/2026, em 2 dias)_
   ⏭️ *Próximos 7 dias*
      ter, 08/12 - Prazo TCC _(estudante)_
      qua, 09/12 - Feriado de Natal _(coordenação)_
   🔄 Atualizado 06/12 21:00`

const WEEKLY_GOLDEN = `🗓️ *SEMANA CEUNES* - 07/12 a 13/12

⚡ *Resumo*
   • 🌧️ Chuva na qui, 10/12: 90%
   • 🍽️ 4 de 5 cardápios divulgados
   • ⏭️ Prazo TCC (ter, 08/12, amanhã)

☀️ *Clima*
   • seg, 07/12: 🌦️ 18-27°C, chuva 80%
   • ter, 08/12: ⛅ 18-27°C, chuva 30%
   • qua, 09/12: ☀️ 18-27°C, chuva 10%
   • qui, 10/12: 🌧️ 18-27°C, chuva 90%
   • sex, 11/12: ⛅ 18-27°C, chuva 30%
   • sab, 12/12: 🌤️ 18-27°C, chuva 20%
   • dom, 13/12: ⛅ 18-27°C, chuva 30%

🍽️ *RU da semana*
   • seg, 07/12: feijoada _(opção: quibe de abóbora)_
   • ter, 08/12: feijoada _(opção: quibe de abóbora)_
   • qua, 09/12: _cardápio não divulgado_
   • qui, 10/12: feijoada _(opção: quibe de abóbora)_
   • sex, 11/12: feijoada _(opção: quibe de abóbora)_

🎓 *Prazos*
   • ter, 08/12 - Prazo TCC

🛑 *Feriados*
   • qua, 09/12 - Feriado de Natal

🔄 *Atualizado*
   • 06/12 21:00`

function dailyInput() {
	return {
		date: DATE,
		weather: weatherReport(),
		menu: menuFixture(),
		calendar: calendarFixture(),
		calendarMeta: { updatedAt: '06/12 21:00', stale: false },
		bulletinTitle: TITLE,
	}
}

Deno.test('dailySummary: golden bulletin with Resumo do dia', async () => {
	const output = await generateDailySummary(dailyInput())
	strictEqual(output, DAILY_GOLDEN)
	const resumo = output.split('\n\n')[1].split('\n')
	strictEqual(resumo[0], '⚡ *Resumo do dia*')
	strictEqual(resumo.length, 4) // heading + 3 bullets
	strictEqual(output.includes(BANNED_PREFIX), false)
})

Deno.test('dailySummary: storm alert reaches Resumo and weather block', async () => {
	const base = weatherReport()
	const stormDay = weatherDay({
		date: '2026-12-07',
		condition: 'Tempestade / Trovoadas',
		emoji: '⛈️',
		storm: true,
		rainProb: 95,
	})
	const output = await generateDailySummary({
		...dailyInput(),
		weather: { ...base, today: stormDay, days: [stormDay, ...base.days.slice(1)] },
	})
	ok(output.includes('   • ⛈️ *Tempestade* prevista, evite áreas abertas'))
	ok(output.includes('⛈️ *ALERTA DE TEMPESTADE*'))
})

Deno.test('dailySummary: menu block always receives the date label', async () => {
	const output = await generateDailySummary(dailyInput())
	ok(output.includes('🍽️ *RU* (seg, 07/12)'))
	ok(!output.includes('RU ()'))
	ok(output.includes('🍞 pão com manteiga, 🥛, ☕'))
	ok(!output.includes('https://'))
	ok(!output.includes('restaurante.saomateus'))
})

Deno.test('dailySummary: calendar lookahead, freshness and stale cache', async () => {
	const output = await generateDailySummary(dailyInput())
	ok(output.includes('🎓 *Calendário*'))
	ok(output.includes('⏭️ *Próximos 7 dias*'))
	ok(output.includes('      ter, 08/12 - Prazo TCC _(estudante)_'))
	ok(output.includes('   🔄 Atualizado 06/12 21:00'))

	const stale = await generateDailySummary({
		...dailyInput(),
		calendarMeta: { updatedAt: '06/12 21:00', stale: true },
	})
	ok(stale.includes('   ⚠️ *Cache de 06/12 21:00* - atualização de domingo falhou'))
	ok(!stale.includes('   🔄 Atualizado 06/12 21:00'))
})

Deno.test('dailySummary: menu changes section lists field diffs', async () => {
	const output = await generateDailySummary({
		...dailyInput(),
		menuChanges: [{
			meal: 'lunch',
			field: 'mainDish',
			from: 'feijoada',
			to: 'virado à paulista',
		}],
	})
	ok(output.includes('🔄 *Cardápio atualizado*'))
	ok(output.includes('   • lunch - mainDish: - feijoada -> + virado à paulista'))
})

Deno.test('dailySummary: eventless day omits calendar and banned phrase', async () => {
	const output = await generateDailySummary({
		date: DATE,
		weather: weatherReport(),
		menu: menuFixture(),
		calendar: analyzeCalendarEvents({}, DATE, 7),
		bulletinTitle: TITLE,
	})
	ok(!output.includes('🎓 *Calendário*'))
	ok(!output.includes(BANNED_PREFIX))
	ok(output.includes('⚡ *Resumo do dia*'))
	strictEqual(output.split('\n\n')[1].split('\n').length, 3) // heading + weather + lunch
})

Deno.test('dailySummary: missing menu renders the shared fallback', async () => {
	const output = await generateDailySummary({
		date: DATE,
		weather: null,
		menu: null,
		calendar: null,
		bulletinTitle: TITLE,
	})
	ok(output.includes('   • _Cardápio ainda não divulgado (ou RU fechado)._'))
	ok(!output.includes('RU ()'))
	ok(!output.includes('🍽️ *RU*'))
})

Deno.test('dailySummary: legacy dateStr input still composes', async () => {
	const output = await generateDailySummary({
		dateStr: '07/12',
		weather: null,
		menu: null,
		calendar: null,
		bulletinTitle: 'Legado',
	})
	const expectedDate = formatWeekdayFullDate(new Date(new Date().getFullYear(), 11, 7, 12))
	ok(output.startsWith(`📡 *Legado* - *${expectedDate}*`))
})

Deno.test('weeklyDigest: golden week composition', async () => {
	const output = await generateWeeklyDigest({
		weekStart: DATE,
		menus: weekMenus(),
		weather: weatherReport(),
		calendar: calendarFixture(),
		calendarMeta: { updatedAt: '06/12 21:00', stale: false },
	})
	strictEqual(output, WEEKLY_GOLDEN)

	const sections = output.split('\n\n')
	strictEqual(sections[0], '🗓️ *SEMANA CEUNES* - 07/12 a 13/12')
	strictEqual(sections[1].split('\n')[0], '⚡ *Resumo*')
	strictEqual(sections[2].split('\n')[0], '☀️ *Clima*')
	strictEqual(sections[2].split('\n').length, 8) // heading + 7 days
	strictEqual(sections[3].split('\n')[0], '🍽️ *RU da semana*')
	strictEqual(sections[4].split('\n')[0], '🎓 *Prazos*')
	strictEqual(sections[5].split('\n')[0], '🛑 *Feriados*')
	strictEqual(sections[6].split('\n')[0], '🔄 *Atualizado*')
	strictEqual(output.includes(BANNED_PREFIX), false)
	strictEqual(output.includes('http'), false)
})

Deno.test('weeklyDigest: stale cache warning', async () => {
	const output = await generateWeeklyDigest({
		weekStart: DATE,
		menus: weekMenus(),
		weather: weatherReport(),
		calendar: calendarFixture(),
		calendarMeta: { updatedAt: '06/12 21:00', stale: true },
	})
	ok(output.includes('   • ⚠️ *Cache de 06/12 21:00* - atualização semanal falhou'))
})

Deno.test('weeklyDigest: empty data fallbacks keep all sections', async () => {
	const output = await generateWeeklyDigest({
		weekStart: DATE,
		menus: [],
		weather: null,
		calendar: null,
	})
	ok(output.startsWith('🗓️ *SEMANA CEUNES* - 07/12 a 13/12'))
	ok(output.includes('   • _Previsão indisponível._'))
	ok(output.includes('   • _Cardápios ainda não divulgados._'))
	ok(output.includes('   • _Calendário indisponível._'))
	ok(output.includes('   • _Horário de atualização indisponível._'))
	strictEqual(output.split('\n\n').length, 7)
})
