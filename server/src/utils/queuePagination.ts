import { AppError } from './errors.js';

type QueuePosition = { createdAt: Date; _id: unknown };

export function queueCursorFilter(value: unknown, direction: 1 | -1) {
  if (value === undefined) return {};
  const match = typeof value === 'string' && /^(-?\d{1,15})\.([0-9a-f]{24})$/.exec(value);
  if (!match) throw new AppError(400, 'INVALID_CURSOR', 'Choose a valid queue page.');

  const createdAt = new Date(Number(match[1]));
  const operator = direction === 1 ? '$gt' : '$lt';
  return {
    $or: [
      { createdAt: { [operator]: createdAt } },
      { createdAt, _id: { [operator]: match[2] } }
    ]
  };
}

export function queuePage<T extends QueuePosition>(rows: T[], size: number) {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > size && last ? `${last.createdAt.getTime()}.${String(last._id)}` : null
  };
}
