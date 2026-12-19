import { defineCli } from './core.js';
// No directive: under C1 nothing ties createCommands<AppContext>() to the factory, so this compiles.
export const wrong = defineCli({ name: 'x', root: { commands: {} }, context: () => ({ api: 1 }) });
