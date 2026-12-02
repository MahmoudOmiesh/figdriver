// Maps stack frames of a bundled `eval` script back to its .ts sources, reading esbuild's source map v3 by hand.

export type SourceMap = { sources: string[]; mappings: string };

/** Per generated line, its segments as [generated column, source index, source line, source column], all 0-based. */
type Lines = [number, number, number, number][][];

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function vlq(segment: string) {
  const values: number[] = [];
  let value = 0;
  let shift = 0;

  for (const ch of segment) {
    const digit = BASE64.indexOf(ch);

    if (digit < 0) throw new Error(`Bad base64 VLQ digit "${ch}" in a source map.`);
    value += (digit & 31) << shift;

    if (digit & 32) shift += 5;
    else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = shift = 0;
    }
  }

  return values;
}

function decode(mappings: string): Lines {
  let [source, line, column] = [0, 0, 0];

  return mappings.split(";").map((text) => {
    let generated = 0;

    return text.split(",").flatMap((segment) => {
      if (!segment) return [];
      const v = vlq(segment);
      generated += v[0];

      if (v.length < 4) return [];
      source += v[1];
      line += v[2];
      column += v[3];

      return [[generated, source, line, column] satisfies [number, number, number, number]];
    });
  });
}

/**
 * Rewrites every `<name>:line:column` in `text` (1-based, as V8 and JavaScriptCore print them) to the source file, line and column the
 * map gives. A position the map does not cover stays as it was.
 */
export function mapStack(text: string, map: SourceMap, name: string) {
  const lines = decode(map.mappings);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return text.replace(new RegExp(`${escaped}:(\\d+):(\\d+)`, "g"), (frame, line: string, column: string) => {
    const segments = lines[Number(line) - 1];

    if (!segments?.length) return frame;
    const at = Number(column) - 1;
    const hit = segments.findLast(([generated]) => generated <= at) ?? segments[0];
    const source = map.sources[hit[1]];

    return source === undefined ? frame : `${source}:${hit[2] + 1}:${hit[3] + 1}`;
  });
}
