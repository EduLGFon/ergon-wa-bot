// menuSummary_test - tests for shared RU menu bulletin formatting
import { type ParsedMenuResult } from '@util/menuParser.ts'
import {
	formatBreakfastLine,
	formatMenuBlock,
	formatTomorrowLine,
	MEAL_HOURS,
} from '@util/menuSummary.ts'
import { deepEqual, ok, strictEqual } from 'node:assert/strict'

Deno.test('menuSummary: formats the breakfast line from bread, milk, coffee, fruit and juice', () => {
	const line = formatBreakfastLine({
		items: [],
		bread: 'pão com manteiga',
		milk: 'integral',
		coffee: 'cafe',
		fruit: 'Banana',
		juice: 'laranja',
		rawBlock: '',
	})

	strictEqual(line, '🍞 pão com manteiga, 🥛, ☕, Banana e suco de laranja')
})

Deno.test('menuSummary: breakfast line renders a single part without conjunction', () => {
	strictEqual(
		formatBreakfastLine({
			items: [],
			bread: 'pão de milho',
			milk: '',
			coffee: '',
			fruit: '',
			juice: '',
			rawBlock: '',
		}),
		'🍞 pão de milho',
	)
})

Deno.test('menuSummary: empty breakfast renders an empty line', () => {
	strictEqual(
		formatBreakfastLine({
			items: [],
			bread: '',
			milk: '',
			coffee: '',
			fruit: '',
			juice: '',
			rawBlock: '',
		}),
		'',
	)
})

Deno.test('menuSummary: formats the menu block with hours, tomorrow line and no source url', () => {
	const tomorrow: ParsedMenuResult = {
		hasMenu: true,
		lunch: { mainDish: 'frango ao molho', optionDish: 'peixe assado', rawBlock: '' },
		rawFullText: '',
	}
	const menu: ParsedMenuResult = {
		hasMenu: true,
		breakfast: {
			items: [],
			bread: 'pão com manteiga',
			milk: 'integral',
			coffee: 'cafe',
			fruit: 'Banana',
			juice: 'laranja',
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
		dinner: { mainDish: 'frango', rawBlock: '' },
		rawFullText: '',
	}

	const lines = formatMenuBlock(menu, {
		dateLabel: 'seg, 07/12',
		tomorrow,
		tomorrowLabel: 'ter, 08/12',
	})

	deepEqual(
		lines,
		[
			'🍽️ *RU* (seg, 07/12)',
			`   ☕ *Café* ${MEAL_HOURS.breakfast}: 🍞 pão com manteiga, 🥛, ☕, Banana e suco de laranja`,
			`   🍛 *Almoço* ${MEAL_HOURS.lunch}: feijoada _(Opção: quibe de abóbora)_`,
			'      ↳ arroz, feijão, couve',
			'      ↳ Saladas: alface e tomate',
			'      ↳ Laranja',
			'      ↳ Suco de acerola',
			`   🍲 *Jantar* ${MEAL_HOURS.dinner}: frango`,
			'   🔭 *Amanhã:* ter, 08/12 - frango ao molho / peixe assado',
		],
	)
})

Deno.test('menuSummary: formats the missing menu line when there is no menu', () => {
	const missing = '   • _Cardápio ainda não divulgado (ou RU fechado)._'
	deepEqual(formatMenuBlock(null), [missing])
	deepEqual(formatMenuBlock({ hasMenu: false, rawFullText: '' }), [missing])
})

Deno.test('menuSummary: omits the tomorrow line when there is no tomorrow menu', () => {
	const lines = formatMenuBlock(
		{ hasMenu: true, lunch: { mainDish: 'feijoada', rawBlock: '' }, rawFullText: '' },
		{ dateLabel: 'seg, 07/12' },
	)

	ok(lines.length === 2)
	strictEqual(lines[0], '🍽️ *RU* (seg, 07/12)')
	strictEqual(lines[1], '   🍛 *Almoço* 11h-13h30: feijoada')
})

Deno.test('menuSummary: formats the tomorrow line from the next day menu', () => {
	strictEqual(
		formatTomorrowLine(
			{
				hasMenu: true,
				lunch: { mainDish: 'frango ao molho', optionDish: 'peixe assado', rawBlock: '' },
				rawFullText: '',
			},
			'ter, 08/12',
		),
		'   🔭 *Amanhã:* ter, 08/12 - frango ao molho / peixe assado',
	)

	strictEqual(formatTomorrowLine(null, 'ter, 08/12'), '')
	strictEqual(formatTomorrowLine({ hasMenu: false, rawFullText: '' }, 'ter, 08/12'), '')
})
