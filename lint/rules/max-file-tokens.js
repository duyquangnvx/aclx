const CHARS_PER_TOKEN = 4;

const rule = {
  meta: {
    type: "suggestion",
    messages: {
      tooLong:
        "About {{tokens}} tokens, over the {{max}}-token budget. Split the file along a seam: move code behind its own interface into another file.",
    },
    schema: [
      {
        type: "object",
        properties: { max: { type: "integer", minimum: 1 } },
        required: ["max"],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { max } = context.options[0];
    return {
      Program(node) {
        const tokens = Math.ceil(context.sourceCode.text.length / CHARS_PER_TOKEN);
        if (tokens > max) context.report({ node, messageId: "tooLong", data: { tokens, max } });
      },
    };
  },
};
export default rule;
