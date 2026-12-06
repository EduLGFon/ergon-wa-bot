// menuDiff - structured RU menu change detection and signature
import { type MealDetails, type ParsedMenuResult } from '@util/menuParser.ts'

export interface MenuChange {
	meal: string
	field: string
	from: string
	to: string
}

const COMPARED_FIELDS = [
	'mainDish',
	'optionDish',
	'sideDish',
	'salads',
	'dessert',
	'juice',
] as const
type ComparedField = (typeof COMPARED_FIELDS)[number]

function normalize(value: string | undefined): string {
	return (value ?? '').trim().toLowerCase()
}

function normalizeItems(items: string[] | undefined): string[] {
	return (items ?? []).map((item) => item.trim().toLowerCase())
}

function sortedItems(items: string[]): string[] {
	return [...items].sort()
}

function sameItems(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false
	const sortedA = sortedItems(a)
	const sortedB = sortedItems(b)
	return sortedA.every((value, index) => value === sortedB[index])
}

function mealField(meal: MealDetails | undefined, field: ComparedField): string | undefined {
	switch (field) {
		case 'mainDish':
			return meal?.mainDish
		case 'optionDish':
			return meal?.optionDish
		case 'sideDish':
			return meal?.sideDish
		case 'salads':
			return meal?.salads
		case 'dessert':
			return meal?.dessert
		case 'juice':
			return meal?.juice
	}
}

function mealSignature(meal: MealDetails | undefined): Record<string, string> {
	const entry: Record<string, string> = {}
	for (const field of COMPARED_FIELDS) {
		entry[field] = normalize(mealField(meal, field))
	}
	return entry
}

export function diffMenus(
	prev: ParsedMenuResult | null,
	next: ParsedMenuResult | null,
): MenuChange[] {
	const changes: MenuChange[] = []

	const prevItems = normalizeItems(prev?.breakfast?.items)
	const nextItems = normalizeItems(next?.breakfast?.items)
	if (!sameItems(prevItems, nextItems)) {
		const sortedPrev = sortedItems(prevItems)
		const sortedNext = sortedItems(nextItems)
		changes.push({
			meal: 'breakfast',
			field: 'items',
			from: sortedPrev.join(' | '),
			to: sortedNext.join(' | '),
		})
	}

	for (const key of ['lunch', 'dinner'] as const) {
		const prevMeal = prev?.[key]
		const nextMeal = next?.[key]
		for (const field of COMPARED_FIELDS) {
			const from = normalize(mealField(prevMeal, field))
			const to = normalize(mealField(nextMeal, field))
			if (from === to) continue
			changes.push({ meal: key, field, from, to })
		}
	}

	return changes
}

export function menuSignature(menu: ParsedMenuResult | null): string {
	const breakfast = menu?.breakfast
	return JSON.stringify({
		hasMenu: menu?.hasMenu ?? false,
		breakfast: {
			items: sortedItems(normalizeItems(breakfast?.items)),
			bread: normalize(breakfast?.bread),
			milk: normalize(breakfast?.milk),
			coffee: normalize(breakfast?.coffee),
			fruit: normalize(breakfast?.fruit),
			juice: normalize(breakfast?.juice),
		},
		lunch: mealSignature(menu?.lunch),
		dinner: mealSignature(menu?.dinner),
	})
}

export function formatMenuChanges(changes: MenuChange[]): string {
	if (changes.length === 0) return ''
	return changes
		.map((change) => {
			const diff = change.from && change.to
				? `- ${change.from} -> + ${change.to}`
				: change.to
				? `+ ${change.to}`
				: `- ${change.from}`
			return `• ${change.meal} - ${change.field}: ${diff}`
		})
		.join('\n')
}
