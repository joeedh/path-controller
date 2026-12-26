import type { JSONAny } from "../../controller";
import { FLAG_BITS } from "./flag_bits";
import type { Enum } from "./items";
import type { Integer, Numeric, UnitSpec } from "./numeric";
import type { Text } from "./text";
import { savedTypeId } from "./type_ids";

// A file holds a property's fields side by side, as it did when they were fields of the property
// class. This module moves them between that form and the categories.

/** The categories of a property that this module knows. */
interface Owner {
  numeric?: Numeric;
  integer?: Integer;
  units?: UnitSpec;
  text?: Text;
  enum?: Enum;
}

const owner = (prop: object) => prop as Owner;

/**
 * What every property writes for these fields, whether or not it is a number. The values are for
 * a property without the category that has the field.
 */
const WITHOUT_CATEGORY = {
  type          : 0,
  subtype       : 0,
  baseUnit      : "undefined",
  displayUnit   : "undefined",
  range         : [-1e17, 1e17],
  uiRange       : [-1e17, 1e17],
  stepIsRelative: false,
  step          : 0.05,
  expRate       : 1.33,
  radix         : 10,
  decimalPlaces : 4,
};

type SavedField = keyof typeof WITHOUT_CATEGORY;

/** The one subtype a file can hold, which is a bit of the saved number. */
const COLOR_SUBTYPE = 1;

/** The value of a field as a file holds it. The STRUCT scripts write through this. */
export function savedField(prop: object, name: SavedField): unknown {
  const { numeric, integer, units } = owner(prop);
  let value: unknown;

  switch (name) {
    case "type":
      value = savedTypeId((prop as { type: string }).type);
      break;
    case "subtype":
      value = units?.dimension === "color" ? COLOR_SUBTYPE : 0;
      break;
    case "baseUnit":
      value = units?.base;
      break;
    case "displayUnit":
      value = units?.display;
      break;
    case "radix":
      value = integer?.radix;
      break;
    default:
      value = numeric?.[name];
  }

  return value ?? WITHOUT_CATEGORY[name];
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

/** Removes a field that the reader put on the property itself, and answers its value. */
export function takeField(prop: object, name: string): unknown {
  const fields = prop as Record<string, unknown>;
  const value = fields[name];
  delete fields[name];
  return value;
}

/** A bound of an open range as it was saved. The binary form of a file keeps only 32 bits of it. */
const savedBound = (bound: number) =>
  Math.abs(bound) === Math.fround(1e17) ? Math.sign(bound) * 1e17 : bound;

/** Moves the fields that the reader left on a property into its categories. */
export function takeSavedFields(prop: object): void {
  const { numeric, integer, units } = owner(prop);

  for (const name of NUMERIC_FIELDS) {
    let value = takeField(prop, name);
    if ((name === "range" || name === "uiRange") && Array.isArray(value)) {
      value = value.map(savedBound);
    }
    if (name === "uiRange" && Array.isArray(value) && value[0] === -1e17 && value[1] === 1e17) {
      value = undefined;
    } else if (value === undefined) {
      continue;
    }
    numeric?.load({ [name]: value });
  }

  const radix = takeField(prop, "radix");
  if (radix !== undefined) {
    integer?.load({ radix: radix as number });
  }

  const unit = (name: string) => {
    const value = takeField(prop, name) as string | undefined;
    return value === "undefined" ? undefined : value;
  };
  units?.load({ base: unit("baseUnit"), display: unit("displayUnit") });
  loadSubtype(prop, takeField(prop, "subtype"));

  chooseDecimalPlaces(numeric, takeField(prop, "decimalPlacesSet"));
}

/** Sets the dimension of `prop` from the `subtype` that a file or a JSON object has. */
export function loadSubtype(prop: object, subtype: unknown): void {
  const isColor = ((subtype as number) & COLOR_SUBTYPE) !== 0;
  owner(prop).units?.load({ dimension: isColor ? "color" : undefined });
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
