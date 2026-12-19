import { createCommands } from './core.js';
import { makeContext, type AppContext } from './context.js';
void makeContext;
export const defineCommand = createCommands<AppContext>(); // run.sh C2 switches to createCommands(makeContext)
