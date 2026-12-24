import { PropTypes } from "../toolprop_abstract";
import nstructjs from "../../util/struct";
import type { JSONAny } from "../../controller";
import { ToolProperty, type OptionsOf } from "./base";
import { Access } from "./access";
import type { CategoryClass } from "./category";
import { Integer, Numeric, UnitSpec } from "./numeric";
import { addNumberJSON, loadNumberJSON } from "./saved_fields";

/** What `IntProperty` and `FloatProperty` do alike with their value. */
abstract class SingleNumber<
  TYPE extends number,
  C extends readonly CategoryClass[],
> extends ToolProperty<number, TYPE, C> {
  declare numeric: Numeric;
  declare units: UnitSpec;

  constructor(value?: number | null, options?: OptionsOf<C, TYPE>) {
    super(options);

    this.data = 0;
    if (value !== undefined && value !== null) {
      this.setValue(value);
      this.wasSet = false;
    }
  }

  parseArg(arg: unknown) {
    if (typeof arg !== "number") {
      throw new Error("expected a number for a number property");
    }
    return arg;
  }

  calcMemSize(): number {
    return super.calcMemSize() + 8 * 8;
  }

  equals(b: this): boolean {
    return this.data === b.data;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    b.data = this.data;
  }

  setValue(val?: number | null): void {
    if (val === undefined || val === null) {
      return;
    }

    if (typeof val !== "number") {
      throw new Error("Invalid number " + val);
    }

    this.data = val;
    super.setValue(val);
  }

  toJSON(): JSONAny {
    return addNumberJSON(this, super.toJSON());
  }

  loadJSON(obj: Record<string, unknown>): this {
    super.loadJSON(obj);
    loadNumberJSON(this, obj);
    return this;
  }
}

const INT_CATEGORIES = [Access, Numeric, Integer, UnitSpec] as const;

export class IntProperty extends SingleNumber<PropTypes["INT"], typeof INT_CATEGORIES> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.IntProperty {
  range            : array(float) | this.numeric.range;
  expRate          : float | this.numeric.expRate;
  step             : float | this.numeric.step;
  slideSpeed       : float | this.numeric.slideSpeed;
  sliderDisplayExp : float | this.numeric.sliderDisplayExp;
  data             : int;
}`
  );
  static PROP_TYPE_ID = PropTypes.INT;
  static categories = INT_CATEGORIES;
  static categoryDefaults = { units: { base: "none", display: "none" } };

  declare integer: Integer;

  setValue(val?: number | null): void {
    if (val === undefined || val === null) {
      return;
    }
    super.setValue(Math.floor(val));
  }
}

ToolProperty.internalRegister(IntProperty);

const FLOAT_CATEGORIES = [Access, Numeric, UnitSpec] as const;

export class FloatProperty extends SingleNumber<PropTypes["FLOAT"], typeof FLOAT_CATEGORIES> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
FloatProperty {
  range            : array(float) | this.numeric.range;
  expRate          : float | this.numeric.expRate;
  step             : float | this.numeric.step;
  slideSpeed       : float | this.numeric.slideSpeed;
  sliderDisplayExp : float | this.numeric.sliderDisplayExp;
  decimalPlaces    : int | this.numeric.decimalPlaces;
  data             : float;
  decimalPlacesSet : bool | this.numeric.explicit.has("decimalPlaces");
}`
  );
  static PROP_TYPE_ID = PropTypes.FLOAT;
  static categories = FLOAT_CATEGORIES;
}

ToolProperty.internalRegister(FloatProperty);
