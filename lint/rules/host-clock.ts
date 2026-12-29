import type { ESTree, Rule, Scope } from "@oxlint/plugins";

const CLOCK = "Date";

const isGlobal = (scope: Scope | null, name: string): boolean => {
  const variable = scope?.set.get(name);
  if (variable !== undefined) return variable.defs.length === 0;
  return scope === null || isGlobal(scope.upper, name);
};

export const hostClock: Rule = {
  meta: {
    type: "problem",
    messages: {
      readsClock:
        "The clock belongs to the Host, src/modules/host/, so that a test can set it. Take the time from the Host this code is given; `new Date(time)` with that time is fine.",
    },
  },
  create(context) {
    const isClock = (callee: ESTree.Expression | ESTree.Super): boolean =>
      callee.type === "Identifier" &&
      callee.name === CLOCK &&
      isGlobal(context.sourceCode.getScope(callee), CLOCK);
    return {
      NewExpression(node) {
        if (node.arguments.length === 0 && isClock(node.callee)) {
          context.report({ node, messageId: "readsClock" });
        }
      },
      CallExpression(node) {
        if (isClock(node.callee)) context.report({ node, messageId: "readsClock" });
      },
    };
  },
};
