import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import type { Quat, Vector2, Vector3, Vector4 } from "../../util/vectormath";
import { Category, FieldSet, type FieldsOf } from "./category";
import { loadMaps } from "./key_pair";
import { takeField } from "./saved_fields";

type VectorValue = Vector2 | Vector3 | Vector4 | Quat;
type Range = [min: number, max: number];

/** How widgets should show a number. */
export class NumericHints extends FieldSet {
  static readonly fields: FieldsOf<NumericHints> = {
    sliderStyle  : { type: "string", default: "auto" },
    uniformSlider: { type: "bool", default: false },
  };
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.NumericHints {
  sliderStyle   : string;
  uniformSlider : bool;
}`
  );

  /** `auto` leaves the choice to the container. */
  declare sliderStyle: "auto" | "simple" | "roller";
  /** Adds a slider that moves every component of a vector together. */
  declare uniformSlider: boolean;
}

/** Takes an end that has no attribute from `from`. */
function rangeAttrs(dom: Element, from: Range): Range | undefined {
  const min = dom.getAttribute("min");
  const max = dom.getAttribute("max");
  if (min === null && max === null) {
    return undefined;
  }
  return [min === null ? from[0] : parseFloat(min), max === null ? from[1] : parseFloat(max)];
}

/** The value is a number, or a vector of them. */
export class Numeric extends Category<number | VectorValue> {
  static readonly key = "numeric";
  static readonly fields: FieldsOf<Numeric> = {
    range           : { type: "object", default: [-1e17, 1e17], attrs: rangeAttrs },
    uiRange         : { type: "object", default: undefined },
    step            : { type: "float", default: 0.1, attrs: true },
    stepIsRelative  : { type: "bool", default: false, attrs: true },
    expRate         : { type: "float", default: 1.33, attrs: true },
    slideSpeed      : { type: "float", default: 1, attrs: true },
    sliderDisplayExp: { type: "float", default: 1, attrs: true },
    decimalPlaces   : { type: "int", default: 4, attrs: true },
  };
  static readonly hints = NumericHints;
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Numeric {
  range            : array(double);
  uiRange          : optional(array(double));
  step             : double;
  stepIsRelative   : bool;
  expRate          : double;
  slideSpeed       : double;
  sliderDisplayExp : double;
  decimalPlaces    : int;
  decimalPlacesSet : bool | this.explicit.has("decimalPlaces");
  ui               : toolprop.NumericHints;
}`
  );

  /** A written value is clamped to it. `[0, 0]` is no range. */
  declare range: Range;
  /** The part of `range` that a slider's track covers. All of it when `undefined`. */
  declare uiRange: Range | undefined;
  declare step: number;
  /** Whether `step` grows with the value. */
  declare stepIsRelative: boolean;
  /** The exponential rate of a roller slider. */
  declare expRate: number;
  /** How fast a roller slider moves. */
  declare slideSpeed: number;
  /** The exponent of the divisions a simple slider draws. It does not change how one drags. */
  declare sliderDisplayExp: number;
  /** A slider rounds what it writes to this many places only when they were chosen. */
  declare decimalPlaces: number;

  declare readonly ui: NumericHints;

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT(reader);
    if (takeField(this, "decimalPlacesSet")) {
      this.explicit.add("decimalPlaces");
    }
  }
}

/** The value is a whole number. */
export class Integer extends Category<number> {
  static readonly key = "integer";
  static readonly fields: FieldsOf<Integer> = {
    radix: { type: "int", default: 10, attrs: true },
  };
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Integer {
  radix : int;
}`
  );

  declare radix: number;
}

/** The value has numbered components. */
export class Vector extends Category<VectorValue> {
  static readonly key = "vector";
  static readonly fields: FieldsOf<Vector> = {
    arity       : { type: "int", default: 0 },
    descriptions: { type: "object", default: undefined },
    icons       : { type: "object", default: undefined },
  };
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Vector {
  descriptions : optional(array(EnumKeyPair)) | this._saveMap(this.descriptions);
  icons        : optional(array(EnumKeyPair)) | this._saveMap(this.icons);
}`
  );

  /** How many components there are. The class decides it, so a file does not hold it. */
  declare arity: number;
  /** By component. */
  declare descriptions: Record<number, string> | undefined;
  /** By component. */
  declare icons: Record<number, number> | undefined;

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT((vector) => {
      reader(vector);
      loadMaps(vector, ["descriptions", "icons"]);
    });
  }
}

/** The value is a rotation. A property with this has `Vector` too. */
export class Quaternion extends Category<Quat> {
  static readonly key = "quaternion";
  static readonly fields: FieldsOf<Quaternion> = {};
}

/** How widgets should show the unit of a value. */
export class UnitHints extends FieldSet {
  static readonly fields: FieldsOf<UnitHints> = {
    editAsBaseUnit: { type: "bool", default: false },
  };
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.UnitHints {
  editAsBaseUnit : bool;
}`
  );

  /** A text box shows the value in the base unit while it is edited. */
  declare editAsBaseUnit: boolean;
}

/** The unit a number is in. `Units` is the table of the units themselves. */
export class UnitSpec extends Category<number | VectorValue> {
  static readonly key = "units";
  static readonly fields: FieldsOf<UnitSpec> = {
    dimension: { type: "string", default: undefined },
    base     : { type: "string", default: undefined, attrs: (dom) => unitAttr(dom, "baseUnit") },
    display  : { type: "string", default: undefined, attrs: (dom) => unitAttr(dom, "displayUnit") },
  };
  static readonly hints = UnitHints;
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.UnitSpec {
  dimension : optional(string);
  base      : optional(string);
  display   : optional(string);
  ui        : toolprop.UnitHints;
}`
  );

  /** What the value measures. `"color"` is a color, and `undefined` says nothing about it. */
  declare dimension: string | undefined;
  /** The unit the value is stored in. `"none"` is no unit, and `undefined` the app's default. */
  declare base: string | undefined;
  /** The unit it is shown in. */
  declare display: string | undefined;

  declare readonly ui: UnitHints;
}

const unitAttr = (dom: Element, name: string) => dom.getAttribute(name) ?? undefined;
