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

    const checkUse = (node) => {
      const parent = node.parent;
      if (TRANSPARENT.has(parent?.type) && parent.expression === node) return checkUse(parent);
      if (TRANSPARENT.has(parent?.type) && parent.argument === node) return checkUse(parent);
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
          globalReferences(globalScope, name)
            .map((reference) => reference.identifier.parent)
            .filter(
              (member) =>
                member?.type === "MemberExpression" &&
                GLOBAL_OBJECTS.includes(member.object.name) &&
                isKey(member.property, member.computed, PROCESS),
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
