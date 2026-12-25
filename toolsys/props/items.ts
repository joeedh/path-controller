import * as util from "../../util/util";
import { ToolPropertyBase, type UtilStringSet } from "./base";
import { Category, FieldSet, type FieldsOf } from "./category";

/**
 * Returns an enum definition without the reverse mapping that a numeric TypeScript enum carries.
 * `enum Mode { A = 0 }` compiles to `{ A: 0, "0": "A" }`, and the `"0"` entry would otherwise be a
 * value of its own. An entry is left out when its key is a number, its value is a string, and
 * that string maps back to that number. `Enum` applies this to what it is given, so an app can
 * pass a TypeScript enum as it is.
 */
export function stripEnumReverseMapping<VALUE extends string | number>(
  def: Readonly<Record<string, VALUE>>
): Record<string, VALUE> {
  const out: Record<string, VALUE> = {};
  for (const k in def) {
    const v = def[k];
    const reverse = typeof v === "string" && String(Number(k)) === k && def[v] === Number(k);
    if (!reverse) {
      out[k] = v;
    }
  }
  return out;
}

/** The items of an enum: the value of each key, or a list of keys that are their own values. */
export type EnumDefinition<VALUE extends string | number = string | number> =
  Readonly<Record<string, VALUE>> | readonly string[];

/** What an app can say of the items of an enum or a string set, by key. */
export interface ItemOptions {
  uiNames?: Readonly<Record<string, string>>;
  descriptions?: Readonly<Record<string, string>>;
  icons?: Readonly<Record<string, number>>;
  /** The icons of the pressed state. */
  icons2?: Readonly<Record<string, number>>;
}

/** The options that `Enum` takes from a property's constructor. */
export interface EnumItemOptions<
  VALUE extends string | number = string | number,
> extends ItemOptions {
  /** The items. A TypeScript enum can be given as it is. */
  enum?: EnumDefinition<VALUE>;
}

/** How a container should show an enum. The default is a dropdown for one value. */
export class EnumHints extends FieldSet {
  static readonly fields: FieldsOf<EnumHints> = {
    useIcons  : { type: "bool", default: false },
    checkboxes: { type: "bool", default: false },
  };

  /** A strip of icon buttons. */
  declare useIcons: boolean;
  /** A strip of checkboxes. */
  declare checkboxes: boolean;
}

/** The value is one of a set of items. Every map here but `keys` is by item key. */
export class Enum<VALUE extends string | number = string | number> extends Category<VALUE> {
  static readonly key = "enum";
  static readonly fields: FieldsOf<Enum> = {
    values      : { type: "object", default: {} },
    keys        : { type: "object", default: {} },
    uiNames     : { type: "object", default: {} },
    descriptions: { type: "object", default: {} },
    given       : { type: "object", default: new Set() },
    icons       : { type: "object", default: {} },
    icons2      : { type: "object", default: {} },
  };
  static readonly hints = EnumHints;

  declare values: Record<string, VALUE>;
  /** The key of each value. */
  declare keys: Record<string | number, string>;
  declare uiNames: Record<string, string>;
  declare descriptions: Record<string, string>;
  /** The keys whose description the app gave. The rest have a name made from the key. */
  declare given: Set<string>;
  declare icons: Record<string, number>;
  /** The icons of the pressed state. */
  declare icons2: Record<string, number>;

  declare readonly ui: EnumHints;

  /** Replaces the items. One whose key was there before keeps its name and its description. */
  define(definition: EnumDefinition<VALUE>): this {
    const items = Array.isArray(definition)
      ? (Object.fromEntries(definition.map((key) => [key, key])) as Record<string, VALUE>)
      : stripEnumReverseMapping(definition as Readonly<Record<string, VALUE>>);
    const { uiNames, descriptions, given } = this;

    this.values = items;
    this.keys = {};
    this.uiNames = {};
    this.descriptions = {};
    for (const key in items) {
      const name = ToolPropertyBase.makeUIName(key);
      this.keys[items[key]] = key;
      this.uiNames[key] = Object.hasOwn(uiNames, key) ? uiNames[key] : name;
      this.descriptions[key] = Object.hasOwn(descriptions, key) ? descriptions[key] : name;
    }
    this.given = new Set([...given].filter((key) => key in items));
    return this;
  }

  /** Gives items their descriptions. */
  describe(descriptions: Readonly<Record<string, string>>): this {
    Object.assign(this.descriptions, descriptions);
    for (const key in descriptions) {
      this.given.add(key);
    }
    return this;
  }

  /** Whether the app gave `key` a description, rather than leaving the name made from the key. */
  hasDescription(key: string): boolean {
    return this.given.has(key);
  }

  /** A number that changes when a key or a value does. */
  calcHash(digest = new util.HashDigest()): number {
    for (const value in this.keys) {
      digest.add(value);
      digest.add(this.keys[value]);
    }
    return digest.get();
  }

  /** Names, descriptions and icons are added to those there are, and `enum` is given to `define`. */
  assign(options: EnumItemOptions<VALUE>): this {
    if (options.enum) {
      this.define(options.enum);
    }
    if (options.descriptions) {
      this.describe(options.descriptions);
    }
    Object.assign(this.uiNames, options.uiNames);
    Object.assign(this.icons, options.icons);
    Object.assign(this.icons2, options.icons2);
    return this;
  }
}

/** The value is any number of the enum's items at once, as bits. A property with this has `Enum`. */
export class Bitfield extends Category<number> {
  static readonly key = "bitfield";
  static readonly fields: FieldsOf<Bitfield> = {};
}

/** What a set of strings can hold: the strings, or an object with them as its keys. */
export type StringSetDefinition = string | Iterable<string> | Readonly<Record<string, string>>;

/** The options that `StringSet` takes from a property's constructor. */
export interface StringSetOptions extends ItemOptions {
  /** The strings the set may hold. */
  values?: StringSetDefinition;
}

/** The strings of a `StringSetDefinition`. */
export function stringsOf(definition: StringSetDefinition): string[] {
  if (typeof definition === "string") {
    return [definition];
  }
  return Symbol.iterator in definition
    ? [...(definition as Iterable<string>)]
    : Object.keys(definition);
}

/** The value is a set of strings, out of the ones in `values`. The other maps are by string. */
export class StringSet extends Category<UtilStringSet> {
  static readonly key = "stringSet";
  static readonly fields: FieldsOf<StringSet> = {
    values      : { type: "object", default: {} },
    uiNames     : { type: "object", default: {} },
    descriptions: { type: "object", default: {} },
    icons       : { type: "object", default: {} },
    icons2      : { type: "object", default: {} },
  };

  /** The strings the set may hold, each under itself. */
  declare values: Record<string, string>;
  declare uiNames: Record<string, string>;
  declare descriptions: Record<string, string>;
  declare icons: Record<string, number>;
  /** The icons of the pressed state. */
  declare icons2: Record<string, number>;

  /** Replaces the strings. The ones that have no name get one made from the string. */
  define(definition: StringSetDefinition): this {
    const strings = stringsOf(definition);
    this.values = Object.fromEntries(strings.map((s) => [s, s]));
    for (const s of strings) {
      if (!Object.hasOwn(this.uiNames, s)) {
        this.uiNames[s] = ToolPropertyBase.makeUIName(s);
      }
    }
    return this;
  }

  /** Names, descriptions and icons are added to those there are, and `values` is given to `define`. */
  assign(options: StringSetOptions): this {
    if (options.values !== undefined) {
      this.define(options.values);
    }
    Object.assign(this.uiNames, options.uiNames);
    Object.assign(this.descriptions, options.descriptions);
    Object.assign(this.icons, options.icons);
    Object.assign(this.icons2, options.icons2);
    return this;
  }
}
