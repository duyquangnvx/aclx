import type { ESTree, Reference, Rule, Scope, Variable } from "@oxlint/plugins";

type Node = ESTree.Node;
type Pattern = ESTree.ObjectPattern | ESTree.ObjectAssignmentTarget;
type Property = Extract<Pattern["properties"][number], { readonly type: "Property" }>;
type ProcessUse = ESTree.MemberExpression | Property;
type Target = ESTree.BindingPattern | ESTree.AssignmentTarget | Property["value"];

const PROCESS_MODULES: readonly unknown[] = ["process", "node:process"];
const PROCESS = "process";
const EXIT = "exit";
const GLOBAL_OBJECTS = ["globalThis", "global"] as const;
const HOST_DIR = "/src/modules/host/";

const isKey = (key: Node, computed: boolean, name: string): boolean =>
  computed
    ? key.type === "Literal" && key.value === name
    : key.type === "Identifier" && key.name === name;

const isProcessSource = (node: Node | null): boolean =>
  node?.type === "Literal" && PROCESS_MODULES.includes(node.value);

const globalReferences = (globalScope: Scope, name: string): readonly Reference[] => {
  const declared = globalScope.set.get(name);
  const implicit = globalScope.through.filter((reference) => reference.identifier.name === name);
  return declared?.defs.length === 0 ? [...implicit, ...declared.references] : implicit;
};

const innerOf = (node: Node): Node | null => {
  if (node.type === "AwaitExpression") return node.argument;
  const isTransparent =
    node.type === "ChainExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSTypeAssertion";
  return isTransparent ? node.expression : null;
};

const outermost = (node: Node): Node => {
  const { parent } = node;
  return parent !== null && innerOf(parent) === node ? outermost(parent) : node;
};

const targetOf = (node: Node): Target | null => {
  const { parent } = node;
  if (parent?.type === "VariableDeclarator") return parent.init === node ? parent.id : null;
  const isAssignment =
    parent?.type === "AssignmentExpression" || parent?.type === "AssignmentPattern";
  return isAssignment && parent.right === node ? parent.left : null;
};

const propertiesNamed = (pattern: Pattern, name: string): readonly Property[] => {
  const properties: readonly Pattern["properties"][number][] = pattern.properties;
  return properties.flatMap((property) =>
    property.type === "Property" && isKey(property.key, property.computed, name) ? [property] : [],
  );
};

const withoutDefault = (target: Target): Target =>
  target.type === "AssignmentPattern" ? target.left : target;

const readsOf = (variable: Variable): readonly Node[] =>
  variable.references
    .filter((reference) => !reference.isWrite())
    .map((reference) => reference.identifier);

export const noProcess: Rule = {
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
    const reportOutsideHost = (node: Node): void => {
      if (!inHost) context.report({ node, messageId: "outsideHost" });
    };
    const reportExit = (node: Node): void => context.report({ node, messageId: "exit" });

    const variablesOf = (identifier: Node & { readonly name: string }): readonly Variable[] => {
      let scope: Scope | null = sourceCode.getScope(identifier);
      while (scope !== null && !scope.set.has(identifier.name)) scope = scope.upper;
      const variable = scope?.set.get(identifier.name);
      return variable === undefined ? [] : [variable];
    };

    const checkTarget = (target: Target | null): readonly Variable[] => {
      if (target?.type === "Identifier") return variablesOf(target);
      if (target?.type === "ObjectPattern") propertiesNamed(target, EXIT).forEach(reportExit);
      return [];
    };

    const checkUse = (use: Node): readonly Variable[] => {
      const node = outermost(use);
      const { parent } = node;
      if (parent?.type === "MemberExpression" && parent.object === node) {
        if (isKey(parent.property, parent.computed, EXIT)) reportExit(parent);
        return [];
      }
      return checkTarget(targetOf(node));
    };

    const processOf = (
      globalObject: Node,
      seen: ReadonlySet<Variable> = new Set(),
    ): readonly ProcessUse[] => {
      const node = outermost(globalObject);
      const { parent } = node;
      if (parent?.type === "MemberExpression" && parent.object === node) {
        return isKey(parent.property, parent.computed, PROCESS) ? [parent] : [];
      }
      const target = targetOf(node);
      if (target?.type === "ObjectPattern") return propertiesNamed(target, PROCESS);
      if (target?.type !== "Identifier") return [];
      return variablesOf(target)
        .filter((variable) => !seen.has(variable))
        .flatMap((variable) =>
          readsOf(variable).flatMap((read) => processOf(read, new Set([...seen, variable]))),
        );
    };

    const checkVariables = (variables: readonly Variable[]): void => {
      const seen = new Set<Variable>();
      let pending = variables;
      while (pending.length > 0) {
        const unseen = [...new Set(pending)].filter((variable) => !seen.has(variable));
        unseen.forEach((variable) => seen.add(variable));
        pending = unseen.flatMap((variable) => readsOf(variable).flatMap(checkUse));
      }
    };

    return {
      ImportDeclaration(node) {
        if (!isProcessSource(node.source)) return;
        reportOutsideHost(node);
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") {
            checkVariables(sourceCode.scopeManager.getDeclaredVariables(specifier));
          } else if (isKey(specifier.imported, false, EXIT)) reportExit(specifier);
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
        if (globalScope === null) return;
        const processUses = globalReferences(globalScope, PROCESS).map(
          (reference) => reference.identifier,
        );
        const globalObjectUses = GLOBAL_OBJECTS.flatMap((name) =>
          globalReferences(globalScope, name).flatMap((reference) =>
            processOf(reference.identifier),
          ),
        );
        const uses: readonly (Reference["identifier"] | ProcessUse)[] = [
          ...processUses,
          ...globalObjectUses,
        ];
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
