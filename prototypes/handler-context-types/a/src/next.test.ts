import { next } from './core.js';
export function nextRejected() {
  // @ts-expect-error wrong type (would pass if the input collapsed to any)
  next('issue close', { id: 1 });
  // @ts-expect-error extra field
  next('issue close', { id: '1', bogus: 1 });
  // @ts-expect-error unknown path
  next('issue delete', { id: '1' });
}
