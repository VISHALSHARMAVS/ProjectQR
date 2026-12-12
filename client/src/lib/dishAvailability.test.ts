import { expect, it } from 'vitest';
import { stockLabel } from './dishAvailability';

it('shows sales permission separately from recipe shortages and untracked stock', () => {
  expect(stockLabel({ available: true, dailyStock: null, reason: 'UNTRACKED' })).toBe('On sale · Untracked');
  expect(stockLabel({ available: true, dailyStock: 5, reason: 'ADVISORY', possibleServings: 0,
    limitingIngredients: ['Batter'] })).toBe('On sale · Shortage warning · 5 left today · 0 recipe portions · Limited by Batter');
});

it('names the reason for a sale restriction without calling a manual pause sold out', () => {
  expect(stockLabel({ available: false, dailyStock: 8, reason: 'MANUAL_OFF' })).toBe('Paused manually');
  expect(stockLabel({ available: false, dailyStock: 0, reason: 'DAILY_LIMIT' })).toBe('Daily limit reached');
  expect(stockLabel({ available: false, dailyStock: null, reason: 'RECIPE_LIMIT', possibleServings: 0,
    limitingIngredients: ['Milk'] })).toBe('Sold out · 0 recipe portions · Limited by Milk');
});
