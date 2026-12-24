import { Curve1D } from "./curve1d";
import { Access, Curve, ToolProperty, PropTypes, type OptionsOf } from "../toolsys/toolprop";
import * as nstructjs from "../util/nstructjs";

import "./curve1d_all";
// lets a path continue past a curve property into the curve
import "./curve1d_api";

const CURVE_CATEGORIES = [Access, Curve] as const;

export class Curve1DProperty extends ToolProperty<
  Curve1D,
  PropTypes["CURVE"],
  typeof CURVE_CATEGORIES
> {
  static PROP_TYPE_ID = PropTypes.CURVE;
  static categories = CURVE_CATEGORIES;
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
      Curve1DProperty {
        data:   Curve1D;
      }
    `
  );

  declare curve: Curve;

  constructor(value?: Curve1D, options?: OptionsOf<typeof CURVE_CATEGORIES, PropTypes["CURVE"]>) {
    super(options);

    this.data = new Curve1D();

    if (value !== undefined) {
      this.setValue(value);
    }

    this.wasSet = false;
  }

  calcMemSize(): number {
    //bleh, just return a largish block size
    return 1024;
  }

  /** Compares the curves' authored state through JSON mode, which writes only STRUCT fields. Each side passes through a load round trip first, because loadSTRUCT canonicalizes derived ordering (the bspline point sort) that a freshly edited curve has not applied yet. */
  override equals(b: this): boolean {
    const authored = (c: Curve1D) => {
      const settled = nstructjs.readJSON(nstructjs.writeJSON(c), Curve1D);
      return JSON.stringify(nstructjs.writeJSON(settled));
    };

    return authored(this.data) === authored(b.data);
  }

  getValue(): Curve1D {
    return this.data;
  }

  evaluate(t: number): number {
    return this.data.evaluate(t);
  }

  setValue(curve: Curve1D | undefined): void {
    if (curve === undefined) {
      return;
    }

    this.data.load(curve);
    super.setValue(curve);
  }

  override copyTo(b: this): void {
    super.copyTo(b);
    b.setValue(this.data);
  }
}
ToolProperty.internalRegister(Curve1DProperty);
