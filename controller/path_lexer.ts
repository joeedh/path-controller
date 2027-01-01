import * as parseutil from "../util/parseutil";
import type { TokFunc } from "../util/parseutil";
import { DataPathError } from "./controller_base";

const tk = <T = string>(name: string, re: RegExp, func?: TokFunc<T>) =>
  new parseutil.tokdef<T>(name, re, func);
const tokens = [
  tk("ID", /[a-zA-Z_$]+[a-zA-Z_$0-9]*/),
  tk<number>("NUM", /-?[0-9]+/, (t) => {
    t.value = parseInt(t.value as unknown as string);
    return t;
  }),
  tk<number>("NUMBER", /-?[0-9]+\.[0-9]*/, (t) => {
    t.value = parseFloat(t.value as unknown as string);
    return t;
  }),
  tk("STRLIT", /'.*?'/, (t) => {
    t.value = t.value.slice(1, t.value.length - 1);
    return t;
  }),
  tk("STRLIT", /".*?"/, (t) => {
    t.value = t.value.slice(1, t.value.length - 1);
    return t;
  }),
  tk("DOT", /\./),
  tk("EQUALS", /(=)|(==)/),
  tk("LSBRACKET", /\[/),
  tk("RSBRACKET", /\]/),
  tk("AND", /&/),
  tk("WS", /[ \t\n\r]+/, () => undefined), //drop token
];

const lexer = new parseutil.lexer(tokens, (t) => {
  console.warn("Parse error", t);
  throw new DataPathError();
});

export const pathParser = new parseutil.parser(lexer);

const parsers: parseutil.parser[] = [];
let parsersUsed = 0;

/** Runs `fn` with a parser of its own, since a getter can resolve another path while one is read. */
export function withPathParser<T>(fn: (parser: parseutil.parser) => T): T {
  const parser = (parsers[parsersUsed] ??= pathParser.copy());
  parsersUsed++;
  try {
    return fn(parser);
  } finally {
    parsersUsed--;
  }
}
