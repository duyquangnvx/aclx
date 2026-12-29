const PROCESS_MODULES = new Set(["process", "node:process"]);
const PROCESS = "process";
const EXIT = "exit";
const GLOBAL_OBJECTS = ["globalThis", "global"];
const TRANSPARENT = new Set([
  "AwaitExpression",
  "ChainExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);
const HOST_DIR = "/src/modules/host/";

const isKey = (node, computed, name) =>
  computed
    ? node.type === "Literal" && node.value === name
    : node.type === "Identifier" && node.name === name;

const isProcessSource = (node) => node?.type === "Literal" && PROCESS_MODULES.has(node.value);

const globalReferences = (globalScope, name) => {
  const declared = globalScope.set.get(name);
  const implicit = globalScope.through.filter((reference) => reference.identifier.name === name);
  return declared?.defs.length === 0 ? [...implicit, ...declared.references] : implicit;
};

const outermost = (node) => {
  const { parent } = node;
  const isWrapped =
    TRANSPARENT.has(parent?.type) && (parent.expression === node || parent.argument === node);
  return isWrapped ? outermost(parent) : node;
};

const targetOf = (node) => {
  const { parent } = node;
  if (parent?.type === "VariableDeclarator" && parent.init === node) return parent.id;
  const isAssigned =
    parent?.type === "AssignmentExpression" || parent?.type === "AssignmentPattern";
  return isAssigned && parent.right === node ? parent.left : null;
};

const propertiesNamed = (pattern, name) =>
  pattern.properties.filter(
    (property) => property.type === "Property" && isKey(property.key, property.computed, name),
  );

const withoutDefault = (target) => (target.type === "AssignmentPattern" ? target.left : target);

const readsOf = (variable) =>
  variable.references
    .filter((reference) => !reference.isWrite())
    .map((reference) => reference.identifier);

const rule = {
  meta: {
    type: "problem",
    messages: {
      outsideHost:
        "Only the Host adapter, src/modules/host/, touches process (argv, env, standard streams, working directory, exit code), so every Run can run on the fake Host that testCli builds. Take what this code needs from the Host it is given.",
      exit: "Never call process.exit: it ends the process before stdout and stderr have flushed. Set the exit code through the Host, which sets process.exitCode.",
    },
  },
  create(context) {
    const inHost = context.filename.replaceAll("\\", "/").includes(HOST_DIR);
    const { sourceCode } = context;
    const reportOutsideHost = (node) => {
      if (!inHost) context.report({ node, messageId: "outsideHost" });
    };
    const reportExit = (node) => context.report({ node, messageId: "exit" });

    const variableOf = (identifier) => {
      let scope = sourceCode.getScope(identifier);
      while (scope !== null && !scope.set.has(identifier.name)) scope = scope.upper;
      return scope?.set.get(identifier.name);
    };

    const checkTarget = (target) => {
      if (target?.type === "Identifier") return [variableOf(target)].filter(Boolean);
      if (target?.type === "ObjectPattern") propertiesNamed(target, EXIT).forEach(reportExit);
      return [];
    };

    const checkUse = (use) => {
      const node = outermost(use);
      const { parent } = node;
      if (parent?.type === "MemberExpression" && parent.object === node) {
        if (isKey(parent.property, parent.computed, EXIT)) reportExit(parent);
        return [];
      }
      return checkTarget(targetOf(node));
    };

    const processOf = (globalObject, seen = new Set()) => {
      const node = outermost(globalObject);
      const { parent } = node;
      if (parent?.type === "MemberExpression" && parent.object === node)
        return isKey(parent.property, parent.computed, PROCESS) ? [parent] : [];
      const target = targetOf(node);
      if (target?.type === "ObjectPattern") return propertiesNamed(target, PROCESS);
      const variable = target?.type === "Identifier" ? variableOf(target) : undefined;
      if (variable === undefined || seen.has(variable)) return [];
      return readsOf(variable).flatMap((read) => processOf(read, new Set([...seen, variable])));
    };

    const checkVariables = (variables) => {
      const seen = new Set();
      const pending = [...variables];
      while (pending.length > 0) {
        const variable = pending.pop();
        if (seen.has(variable)) continue;
        seen.add(variable);
        pending.push(...readsOf(variable).flatMap(checkUse));
      }
    };

    return {
      ImportDeclaration(node) {
        if (!isProcessSource(node.source)) return;
        reportOutsideHost(node);
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier" && isKey(specifier.imported, false, EXIT)) {
            reportExit(specifier);
            continue;
          }
          if (specifier.type !== "ImportSpecifier")
            checkVariables(sourceCode.scopeManager.getDeclaredVariables(specifier));
        }
      },
      ExportNamedDeclaration(node) {
        if (!isProcessSource(node.source)) return;
        reportOutsideHost(node);
        for (const specifier of node.specifiers) {
          if (isKey(specifier.local, false, EXIT)) reportExit(specifier);
        }
      },
      ExportAllDeclaration(node) {
        if (isProcessSource(node.source)) reportOutsideHost(node);
      },
      ImportExpression(node) {
        if (!isProcessSource(node.source)) return;
        reportOutsideHost(node);
        checkVariables(checkUse(node));
      },
      "Program:exit"() {
        const { globalScope } = sourceCode.scopeManager;
        const processUses = globalReferences(globalScope, PROCESS).map(
          (reference) => reference.identifier,
        );
        const globalObjectUses = GLOBAL_OBJECTS.flatMap((name) =>
          globalReferences(globalScope, name).flatMap((reference) =>
            processOf(reference.identifier),
          ),
        );
        const uses = [...processUses, ...globalObjectUses];
        for (const use of uses) reportOutsideHost(use);
        checkVariables(
          uses.flatMap((use) =>
            use.type === "Property" ? checkTarget(withoutDefault(use.value)) : checkUse(use),
          ),
        );
      },
    };
  },
};
export default rule;
