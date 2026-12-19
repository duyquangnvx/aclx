const OWN_INTERNALS = /^\.\//u;

const reExportFromElsewhere = (node) =>
  (node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration") &&
  node.source !== null &&
  !OWN_INTERNALS.test(node.source.value);

const rule = {
  meta: {
    type: "problem",
    messages: {
      passThrough:
        "This file only re-exports another module, so callers gain nothing by importing it. Import that module directly, or give this one behaviour of its own.",
    },
  },
  create(context) {
    return {
      Program(program) {
        if (program.body.length > 0 && program.body.every(reExportFromElsewhere)) {
          context.report({ node: program, messageId: "passThrough" });
        }
      },
    };
  },
};
export default rule;
