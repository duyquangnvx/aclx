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

const REQUIRE = "require";

const loadsProcess = ({ callee, arguments: [source] }) =>
  source?.type === "Literal" &&
  (source.value === "node:process" ||
    (source.value === PROCESS && callee.type === "Identifier" && callee.name === REQUIRE));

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

    const assignedVariable = (assignment) => {
      if (assignment.left.type !== "Identifier") return [];
      const reference = sourceCode
        .getScope(assignment)
        .references.find((candidate) => candidate.identifier === assignment.left);
      return reference?.resolved ? [reference.resolved] : [];
    };

    const checkUse = (use) => {
      const node = outermost(use);
      const { parent } = node;
      if (parent?.type === "ObjectPattern") {
        return sourceCode.scopeManager
          .getDeclaredVariables(parent.parent)
          .filter((variable) => variable.name === node.value.name);
      }
      if (parent?.type === "MemberExpression" && parent.object === node) {
        if (isKey(parent.property, parent.computed, EXIT)) reportExit(parent);
        return [];
      }
      if (parent?.type === "AssignmentExpression" && parent.right === node)
        return assignedVariable(parent);
      if (parent?.type !== "VariableDeclarator" || parent.init !== node) return [];
      if (parent.id.type === "Identifier")
        return sourceCode.scopeManager.getDeclaredVariables(parent);
      if (parent.id.type !== "ObjectPattern") return [];
      for (const property of parent.id.properties) {
        if (property.type === "Property" && isKey(property.key, property.computed, EXIT))
          reportExit(property);
      }
      return [];
    };

    const processOf = (globalObject, seen = new Set()) => {
      const node = outermost(globalObject);
      const { parent } = node;
      if (parent?.type === "MemberExpression" && parent.object === node)
        return isKey(parent.property, parent.computed, PROCESS) ? [parent] : [];
      if (parent?.type !== "VariableDeclarator" || parent.init !== node) return [];
      if (parent.id.type === "ObjectPattern") {
        return parent.id.properties.filter(
          (property) =>
            property.type === "Property" && isKey(property.key, property.computed, PROCESS),
        );
      }
      return sourceCode.scopeManager
        .getDeclaredVariables(parent)
        .filter((variable) => !seen.has(variable))
        .flatMap((variable) => {
          const seenNow = new Set([...seen, variable]);
          return variable.references
            .filter((reference) => !reference.isWrite())
            .flatMap((reference) => processOf(reference.identifier, seenNow));
        });
    };

    const checkVariables = (variables) => {
      const seen = new Set();
      const pending = [...variables];
      while (pending.length > 0) {
        const variable = pending.pop();
        if (seen.has(variable)) continue;
        seen.add(variable);
        for (const reference of variable.references) {
          if (reference.isWrite()) continue;
          pending.push(...checkUse(reference.identifier));
        }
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
      CallExpression(node) {
        if (!loadsProcess(node)) return;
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
        checkVariables(uses.flatMap(checkUse));
      },
    };
  },
};
export default rule;
