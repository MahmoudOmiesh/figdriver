import * as acorn from "acorn";

const PARSE: acorn.Options = {
  ecmaVersion: "latest",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
};

function bareObjectExpression(code: string): string | undefined {
  try {
    const first = acorn.tokenizer(code, PARSE).getToken();

    if (first.type.label !== "{") return;
    const expr = acorn.parseExpressionAt(code, first.start, PARSE);
    const tail = acorn.parse(code.slice(expr.end), PARSE);

    if (tail.body.every((s) => s.type === "EmptyStatement")) return code.slice(expr.start, expr.end);
  } catch {
    return;
  }
}

/**
 * Wrap plain JavaScript `eval` input in an isolated async function scope so top-level declarations
 * never leak into the Figma tab across runs, top-level `await` and `return` work natively, and
 * single or trailing expressions still return their value.
 */
export function wrapEval(code: string): string {
  const bareObject = bareObjectExpression(code);

  if (bareObject !== undefined) return `(async () => (\n${bareObject}\n))()`;

  let program: acorn.Program;

  try {
    program = acorn.parse(code, PARSE);
  } catch {
    return `(async () => {\n${code}\n})()`;
  }

  const last = [...program.body].reverse().find((s) => s.type !== "EmptyStatement");

  if (last?.type !== "ExpressionStatement") return `(async () => {\n${code}\n})()`;
  const expr = code.slice(last.expression.start, last.expression.end);

  return `(async () => {\n${code.slice(0, last.start)}return (\n${expr}\n);${code.slice(last.end)}\n})()`;
}
