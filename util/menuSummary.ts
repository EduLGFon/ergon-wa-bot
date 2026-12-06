// menuSummary - shared RU menu bulletin formatting
// - single source for meal hours, breakfast line and menu block rendering
import { type ParsedMenuResult } from '@util/menuParser.ts'

export const MEAL_HOURS: Record<'breakfast' | 'lunch' | 'dinner', string> = {
	breakfast: '7h-8h',
	lunch: '11h-13h30',
	dinner: '17h-19h',
}

const MEAL_META: Record<'breakfast' | 'lunch' | 'dinner', { name: string; emoji: string }> = {
	breakfast: { name: 'Café', emoji: '☕' },
	lunch: { name: 'Almoço', emoji: '🍛' },
	dinner: { name: 'Jantar', emoji: '🍲' },
}

const MISSING_MENU_LINE = '   • _Cardápio ainda não divulgado (ou RU fechado)._'

export function formatBreakfastLine(b: NonNullable<ParsedMenuResult['breakfast']>): string {
	const parts: string[] = []
	if (b.bread) parts.push(`🍞 ${b.bread}`)
	if (b.milk) parts.push('🥛')
	if (b.coffee) parts.push('☕')
	if (b.fruit) parts.push(b.fruit)
	if (b.juice) parts.push(`suco de ${b.juice}`)
	if (parts.length === 0) return ''
	if (parts.length === 1) return parts[0]
	return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`
}

export function formatMenuBlock(
	menu: ParsedMenuResult | null,
	opts?: { dateLabel?: string; tomorrow?: ParsedMenuResult | null; tomorrowLabel?: string },
): string[] {
	if (!menu || !menu.hasMenu) return [MISSING_MENU_LINE]

	const lines: string[] = [`🍽️ *RU* (${opts?.dateLabel ?? ''})`]

	if (menu.breakfast) {
		const breakfastLine = formatBreakfastLine(menu.breakfast)
		if (breakfastLine) {
			const meta = MEAL_META.breakfast
			lines.push(`   ${meta.emoji} *${meta.name}* ${MEAL_HOURS.breakfast}: ${breakfastLine}`)
		}
	}

	for (const key of ['lunch', 'dinner'] as const) {
		const meal = menu[key]
		if (!meal) continue
		const meta = MEAL_META[key]
		const mainDish = meal.mainDish || 'Prato do dia'
		const optionSuffix = meal.optionDish ? ` _(Opção: ${meal.optionDish})_` : ''
		lines.push(`   ${meta.emoji} *${meta.name}* ${MEAL_HOURS[key]}: ${mainDish}${optionSuffix}`)

		const subItems: string[] = []
		if (meal.sideDish) subItems.push(meal.sideDish)
		if (meal.salads) subItems.push(`Saladas: ${meal.salads}`)
		if (meal.dessert) subItems.push(meal.dessert)
		if (meal.juice) subItems.push(`Suco de ${meal.juice}`)
		for (const item of subItems) {
			lines.push(`      ↳ ${item}`)
		}
	}

	const tomorrowLine = formatTomorrowLine(opts?.tomorrow ?? null, opts?.tomorrowLabel ?? '')
	if (tomorrowLine) lines.push(tomorrowLine)

	return lines
}

export function formatTomorrowLine(menu: ParsedMenuResult | null, label: string): string {
	if (!menu || !menu.hasMenu) return ''
	const meal = menu.lunch ?? menu.dinner
	const dishParts: string[] = []
	if (meal?.mainDish) dishParts.push(meal.mainDish)
	if (meal?.optionDish) dishParts.push(meal.optionDish)
	const dish = dishParts.join(' / ')
	if (!dish) return ''
	return `   🔭 *Amanhã:* ${label} - ${dish}`
}
