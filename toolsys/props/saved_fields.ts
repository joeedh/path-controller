import * as nstructjs from "../../util/nstructjs";
import type { JSONAny } from "../../controller";
import { FLAG_BITS } from "./flag_bits";
import type { Enum, StringSet, StringSetDefinition } from "./items";
import type { EnumKeyPair } from "./key_pair";
import type { Integer, Numeric, UnitSpec, Vector } from "./numeric";
import type { Text } from "./text";

// Files from before version 3 hold every field of a property side by side, as they were when they
// were fields of the property class. This module puts those into the categories. `toJSON` still
// has some of the same fields.

/** The parts of a property that this module knows. */
interface Owner {
  flag: number;
  numeric?: Numeric;
  integer?: Integer;
  vector?: Vector;
  units?: UnitSpec;
  text?: Text;
  enum?: Enum;
  stringSet?: StringSet;
}

const owner = (prop: object) => prop as Owner;

/** The one subtype there is, which is a bit of the number. */
const COLOR_SUBTYPE = 1;

/** The number that `toJSON` has for the dimension of a property. */
export const savedSubtype = (prop: object): number | undefined =>
  owner(prop).units?.dimension === "color" ? COLOR_SUBTYPE : undefined;

/** Sets the dimension of `prop` from the `subtype` that an old file or a `toJSON` object has. */
export function loadSubtype(prop: object, subtype: unknown): void {
  const isColor = ((subtype as number) & COLOR_SUBTYPE) !== 0;
  owner(prop).units?.load({ dimension: isColor ? "color" : undefined });
}

/** Removes a field that the reader put on an object, and answers its value. */
export function takeField(target: object, name: string): unknown {
  const fields = target as Record<string, unknown>;
  const value = fields[name];
  delete fields[name];
  return value;
}

/** What each property of an old file has, whether or not it is a number. */
const FLAT_FIELDS = [
  "type",
  "flag",
  "subtype",
  "baseUnit",
  "displayUnit",
  "range",
  "uiRange",
  "stepIsRelative",
  "step",
  "expRate",
  "radix",
  "decimalPlaces",
] as const;

/** What a property has besides, by the key of a category it has. */
const FLAT_CATEGORY_FIELDS: { [K in keyof Owner]?: readonly string[] } = {
  numeric  : ["slideSpeed", "sliderDisplayExp", "decimalPlacesSet"],
  vector   : ["hasUniformSlider", "descriptions", "iconmap"],
  text     : ["multiLineIdleTimeout", "multiLine", "richTextFormat"],
  stringSet: ["values"],
  enum: ["_keys", "_values", "_ui_value_names", "_iconmap", "_iconmap2", "_descriptions", "_given"],
};

/**
 * Removes the old fields from `record`, except those that the script of the property's class has
 * as fields of its own.
 */
export function removeFlat(prop: object, record: Record<string, unknown>): void {
  const { structName } = prop.constructor as nstructjs.StructableClass;
  const own = new Set(nstructjs.manager.get_struct(structName!).fields.map(({ name }) => name));
  const besides = Object.entries(FLAT_CATEGORY_FIELDS).flatMap(([key, names]) =>
    key in prop ? names : []
  );

  for (const name of [...FLAT_FIELDS, ...besides]) {
    if (!own.has(name)) {
      delete record[name];
    }
  }
}

const NUMERIC_FIELDS = [
  "range",
  "uiRange",
  "step",
  "stepIsRelative",
  "expRate",
  "slideSpeed",
  "sliderDisplayExp",
  "decimalPlaces",
] as const;

/** A bound of an open range as it was saved. The binary form of a file keeps only 32 bits of it. */
const savedBound = (bound: number) =>
  Math.abs(bound) === Math.fround(1e17) ? Math.sign(bound) * 1e17 : bound;

/** A map of an old file. A pair in raw JSON has text for a number, and one from the reader has not. */
const mapOf = <T extends string | number>(pairs: unknown): Record<string, T> =>
  Object.fromEntries(
    ((pairs ?? []) as EnumKeyPair[]).map(({ key, val, val_is_int }) => [
      key,
      (val_is_int ? Number(val) : val) as T,
    ])
  );

function loadFlatNumeric(numeric: Numeric, record: Record<string, unknown>): void {
  for (const name of NUMERIC_FIELDS) {
    let value = record[name];
    if ((name === "range" || name === "uiRange") && Array.isArray(value)) {
      value = value.map(savedBound);
    }
    if (name === "uiRange" && Array.isArray(value) && value[0] === -1e17 && value[1] === 1e17) {
      value = undefined;
    } else if (value === undefined) {
      continue;
    }
    numeric.load({ [name]: value });
  }
  chooseDecimalPlaces(numeric, record.decimalPlacesSet);
}

function loadFlatEnum(items: Enum, record: Record<string, unknown>): void {
  items.load({
    keys        : mapOf(record._keys),
    values      : mapOf(record._values),
    uiNames     : mapOf(record._ui_value_names),
    descriptions: mapOf(record._descriptions),
    icons       : mapOf(record._iconmap),
    icons2      : mapOf(record._iconmap2),
  });
  if (record._given) {
    items.load({ given: new Set(record._given as string[]) });
  } else {
    items.guessGiven();
  }
}

/**
 * Sets the categories of `prop` from the fields of a file older than version 3. `record` is the raw
 * JSON, or the property itself when the reader has left the fields on it.
 */
export function loadFlat(prop: object, record: Record<string, unknown>): void {
  const target = owner(prop);
  const { numeric, integer, vector, units, text, enum: items, stringSet } = target;

  if (record.flag !== undefined) {
    target.flag = record.flag as number;
  }
  if (numeric) {
    loadFlatNumeric(numeric, record);
  }
  if (record.radix !== undefined) {
    integer?.load({ radix: record.radix as number });
  }

  const unit = (name: string) => {
    const value = record[name] as string | undefined;
    return value === "undefined" ? undefined : value;
  };
  units?.load({ base: unit("baseUnit"), display: unit("displayUnit") });
  loadSubtype(prop, record.subtype);

  if (vector && record.descriptions) {
    const descriptions = mapOf<string>(record.descriptions);
    // the old scripts wrote an empty map for none
    vector.load({ descriptions: Object.keys(descriptions).length ? descriptions : undefined });
  }
  if (record.hasUniformSlider !== undefined) {
    numeric?.ui.load({ uniformSlider: record.hasUniformSlider === true });
  }

  if (text) {
    // only version 1 has `multiLine`, and its timeout was a default that nobody chose
    const isVersion1 = "multiLine" in record;
    text.load({
      richTextFormat: (record.richTextFormat ?? undefined) as string | undefined,
      idleTimeout: isVersion1
        ? undefined
        : ((record.multiLineIdleTimeout ?? undefined) as number | undefined),
    });
    if (record.multiLine) {
      text.ui.load({ multiline: true });
    }
  }

  if (items) {
    loadFlatEnum(items, record);
  }
  if (record.values) {
    stringSet?.define(record.values as StringSetDefinition);
  }
}

/** Leaves the choice as it is when `chosen` is not there, as in a file older than the field. */
function chooseDecimalPlaces(numeric: Numeric | undefined, chosen: unknown): void {
  if (chosen === true) {
    numeric?.explicit.add("decimalPlaces");
  } else if (chosen === false) {
    numeric?.explicit.delete("decimalPlaces");
  }
}

/** Adds to `json` what a number's `toJSON` has beyond any property's. */
export function addNumberJSON(prop: object, json: JSONAny): JSONAny {
  const { numeric, integer } = owner(prop);
  json.expRate = numeric!.expRate;

  if (integer) {
    json.radix = integer.radix;
  } else {
    json.decimalPlaces = numeric!.decimalPlaces;
    json.decimalPlacesSet = numeric!.explicit.has("decimalPlaces");
  }
  return json;
}

export function loadNumberJSON(prop: object, obj: Record<string, unknown>): void {
  const { numeric, integer } = owner(prop);

  for (const name of ["range", "step", "expRate"] as const) {
    if (name in obj) {
      numeric!.load({ [name]: obj[name] });
    }
  }
  if ("ui_range" in obj) {
    numeric!.load({ uiRange: obj.ui_range as [number, number] });
  }

  if (integer) {
    integer.load({ radix: (obj.radix as number) || integer.radix });
  } else {
    numeric!.load({ decimalPlaces: (obj.decimalPlaces as number) || numeric!.decimalPlaces });
    chooseDecimalPlaces(numeric, obj.decimalPlacesSet);
  }
}

const {
  SIMPLE_SLIDER,
  FORCE_ROLLER_SLIDER,
  EDIT_AS_BASE_UNIT,
  MULTILINE_STRING,
  RICH_TEXT_STRING,
  USE_ICONS,
  FORCE_ENUM_CHECKBOXES,
} = FLAG_BITS;

/** The bits of a property's flag that are held as presentation hints. */
export function hintMask(prop: object): number {
  const { numeric, units, text, enum: items } = owner(prop);
  return (
    (numeric ? SIMPLE_SLIDER | FORCE_ROLLER_SLIDER : 0) |
    (units ? EDIT_AS_BASE_UNIT : 0) |
    (text ? MULTILINE_STRING | RICH_TEXT_STRING : 0) |
    (items ? USE_ICONS | FORCE_ENUM_CHECKBOXES : 0)
  );
}

export function packHints(prop: object): number {
  const { numeric, units, text, enum: items } = owner(prop);
  const style = numeric?.ui.sliderStyle;

  return (
    (style === "simple" ? SIMPLE_SLIDER : 0) |
    (style === "roller" ? FORCE_ROLLER_SLIDER : 0) |
    (units?.ui.editAsBaseUnit ? EDIT_AS_BASE_UNIT : 0) |
    (text?.ui.multiline ? MULTILINE_STRING : 0) |
    (text?.ui.richText ? RICH_TEXT_STRING : 0) |
    (items?.ui.useIcons ? USE_ICONS : 0) |
    (items?.ui.checkboxes ? FORCE_ENUM_CHECKBOXES : 0)
  );
}

/** Sets the hints from the bits of `flag`, which do not say which hints were chosen. */
export function unpackHints(prop: object, flag: number): void {
  const { numeric, units, text, enum: items } = owner(prop);
  numeric?.ui.load({
    sliderStyle: flag & FORCE_ROLLER_SLIDER ? "roller" : flag & SIMPLE_SLIDER ? "simple" : "auto",
  });
  units?.ui.load({ editAsBaseUnit: (flag & EDIT_AS_BASE_UNIT) !== 0 });
  text?.ui.load({
    multiline: (flag & MULTILINE_STRING) !== 0,
    richText : (flag & RICH_TEXT_STRING) !== 0,
  });
  items?.ui.load({
    useIcons  : (flag & USE_ICONS) !== 0,
    checkboxes: (flag & FORCE_ENUM_CHECKBOXES) !== 0,
  });
}
