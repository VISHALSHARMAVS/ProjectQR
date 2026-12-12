import type { MenuItem } from '../types';

export type DishStatus = Pick<MenuItem, 'available' | 'dailyStock' | 'sellableQty' | 'possibleServings' | 'reason' | 'inventoryMode' | 'limitingIngredients'>;

export function stockLabel(item: DishStatus) {
  const details: string[] = [];
  if (item.reason === 'MANUAL_OFF') details.push('Paused manually');
  else if (item.reason === 'DAILY_LIMIT') details.push('Daily limit reached');
  else details.push(item.available ? 'On sale' : 'Sold out');
  if (item.reason === 'ADVISORY') details.push('Shortage warning');
  if (item.available && item.dailyStock != null) details.push(item.dailyStock + ' left today');
  if (item.possibleServings != null) {
    details.push(item.possibleServings + ' recipe portions');
    if (item.limitingIngredients?.length) details.push('Limited by ' + item.limitingIngredients.join(', '));
  } else if (item.dailyStock == null) details.push('Untracked');
  return details.join(' · ');
}
