import type { MenuItem } from '../types';

export type DishStatus = Pick<MenuItem, 'available' | 'dailyStock' | 'sellableQty' | 'possibleServings' | 'reason' | 'inventoryMode' | 'limitingIngredients'>;

export function stockLabel(item: DishStatus) {
  const limit = item.sellableQty ?? item.dailyStock;
  const details = [];
  if (item.reason === 'MANUAL_OFF') details.push('Manually closed');
  else if (item.reason === 'DAILY_LIMIT') details.push('Daily limit reached');
  else if (item.reason === 'RECIPE_LIMIT') details.push('Recipe sold out');
  else if (item.reason === 'ADVISORY') details.push('Shortage warning');
  if (item.available && limit != null) details.push(limit + ' left');
  if (item.possibleServings != null) {
    details.push(item.possibleServings + ' recipe portions');
    if (item.limitingIngredients?.length) details.push('Limited by ' + item.limitingIngredients.join(', '));
  } else if (item.dailyStock == null) details.push('Untracked');
  return details.join(' · ');
}
