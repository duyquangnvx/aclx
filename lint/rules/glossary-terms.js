import { existsSync, readFileSync } from "node:fs";

const AVOID = /^_Avoid_:\s*(.+)$/gmu;
const PARAMETER_OWNERS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "TSDeclareFunction",
]);
const KEY_OWNERS = new Set([
  "PropertyDefinition",
  "MethodDefinition",
  "TSPropertySignature",
  "TSMethodSignature",
]);

const words = (name) =>
  name
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .split(/[\s_$]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

const avoidedTerms = (path) =>
  existsSync(path)
    ? [...readFileSync(path, "utf8").matchAll(AVOID)].flatMap((match) =>
        match[1].split(",").map((term) => term.trim().toLowerCase().split(/\s+/u)),
      )
    : [];

const startsAt = (nameWords, phrase, start) =>
  phrase.every((word, offset) => nameWords[start + offset] === word);

const contains = (nameWords, term) =>
  nameWords.some((_, start) => startsAt(nameWords, term, start));

const withoutPhrases = (nameWords, phrases) =>
  nameWords.reduce(
    ({ kept, skip }, word, index) => {
      if (skip > 0) return { kept, skip: skip - 1 };
      const phrase = phrases.find((candidate) => startsAt(nameWords, candidate, index));
      if (phrase) return { kept, skip: phrase.length - 1 };
      return { kept: [...kept, word], skip: 0 };
    },
    { kept: [], skip: 0 },
  ).kept;

const declares = (node) => {
  const { parent } = node;
  if (parent.id === node) return true;
  if (PARAMETER_OWNERS.has(parent.type)) return parent.params.includes(node);
  return KEY_OWNERS.has(parent.type) && parent.key === node;
};

const rule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          glossary: { type: "string" },
          allow: { type: "array", items: { type: "string" } },
        },
        required: ["glossary"],
        additionalProperties: false,
      },
    ],
    messages: {
      avoided:
        "'{{name}}' uses '{{term}}', which GLOSSARY.md says to avoid. Rename it with the glossary's term.",
    },
  },
  create(context) {
    const { glossary, allow = [] } = context.options[0];
    const terms = avoidedTerms(glossary);
    if (terms.length === 0) return {};
    const allowed = allow.map((phrase) => phrase.toLowerCase().split(/\s+/u));
    return {
      Identifier(node) {
        if (!declares(node)) return;
        const nameWords = withoutPhrases(words(node.name), allowed);
        const term = terms.find((candidate) => contains(nameWords, candidate));
        if (term)
          context.report({
            node,
            messageId: "avoided",
            data: { name: node.name, term: term.join(" ") },
          });
      },
    };
  },
};
export default rule;
