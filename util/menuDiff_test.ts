// menuDiff_test - tests for structured menu diff and signature
import { type ParsedMenuResult } from '@util/menuParser.ts'
import { diffMenus, formatMenuChanges, menuSignature } from '@util/menuDiff.ts'
import { deepEqual, ok, strictEqual } from 'node:assert/strict'

function menuWithLunch(mainDish?: string, optionDish?: string): ParsedMenuResult {
	return { hasMenu: true, lunch: { mainDish, optionDish, rawBlock: '' }, rawFullText: '' }
}

Deno.test('menuDiff: reports no changes for identical menus', () => {
	deepEqual(diffMenus(menuWithLunch('feijoada', 'quibe'), menuWithLunch('feijoada', 'quibe')), [])
})

Deno.test('menuDiff: compares lunch main dish case-insensitively after trimming', () => {
	deepEqual(diffMenus(menuWithLunch('Feijoada '), menuWithLunch('feijoada')), [])
})

Deno.test('menuDiff: reports a changed main dish', () => {
	deepEqual(diffMenus(menuWithLunch('feijoada'), menuWithLunch('frango')), [
		{ meal: 'lunch', field: 'mainDish', from: 'feijoada', to: 'frango' },
	])
})

Deno.test('menuDiff: renders an added field from an empty previous side', () => {
	deepEqual(diffMenus(null, menuWithLunch('feijoada')), [
		{ meal: 'lunch', field: 'mainDish', from: '', to: 'feijoada' },
	])
})

Deno.test('menuDiff: renders a removed field to an empty next side', () => {
	deepEqual(diffMenus(menuWithLunch('feijoada'), null), [
		{ meal: 'lunch', field: 'mainDish', from: 'feijoada', to: '' },
	])
})

Deno.test('menuDiff: compares breakfast items', () => {
	deepEqual(
		diffMenus(
			{
				hasMenu: true,
				breakfast: {
					items: ['*Fruta:* Banana'],
					bread: '',
					milk: '',
					coffee: '',
					fruit: '',
					juice: '',
					rawBlock: '',
				},
				rawFullText: '',
			},
			{
				hasMenu: true,
				breakfast: {
					items: ['Banana'],
					bread: '',
					milk: '',
					coffee: '',
					fruit: '',
					juice: '',
					rawBlock: '',
				},
				rawFullText: '',
			},
		),
		[{ meal: 'breakfast', field: 'items', from: '*fruta:* banana', to: 'banana' }],
	)
})

Deno.test('menuDiff: builds a stable normalized signature', () => {
	const a = menuWithLunch('Feijoada')
	const b = menuWithLunch('feijoada')
	ok(menuSignature(a) === menuSignature(b))

	strictEqual(menuSignature(null), menuSignature({ hasMenu: false, rawFullText: '' }))
	strictEqual(menuSignature(menuWithLunch('feijoada')), menuSignature(menuWithLunch('feijoada')))
	ok(menuSignature(menuWithLunch('feijoada')) !== menuSignature(menuWithLunch('frango')))
})

Deno.test('menuDiff: formats changes with plus and minus markers', () => {
	strictEqual(formatMenuChanges([]), '')
	strictEqual(
		formatMenuChanges([{ meal: 'lunch', field: 'mainDish', from: '', to: 'frango' }]),
		'• lunch - mainDish: + frango',
	)
	strictEqual(
		formatMenuChanges([{ meal: 'lunch', field: 'dessert', from: 'melancia', to: '' }]),
		'• lunch - dessert: - melancia',
	)
	strictEqual(
		formatMenuChanges([{ meal: 'lunch', field: 'mainDish', from: 'feijoada', to: 'frango' }]),
		'• lunch - mainDish: - feijoada -> + frango',
	)
})
