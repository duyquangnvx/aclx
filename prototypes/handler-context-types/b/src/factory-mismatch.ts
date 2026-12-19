import { defineCli } from './core.js';
// @ts-expect-error a factory whose result is not the registered AppContext is rejected
export const wrong = defineCli({ name: 'x', root: { commands: {} }, context: () => ({ api: 1 }) });
