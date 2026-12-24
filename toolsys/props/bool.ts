import nstructjs from "../../util/struct";
import { PropTypes } from "../toolprop_abstract";
import { ToolProperty, type OptionsOf } from "./base";

export class BoolProperty extends ToolProperty<boolean, PropTypes["BOOL"]> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.BoolProperty {
  data : bool;
}
`
  );
  static PROP_TYPE_ID = PropTypes.BOOL;

  constructor(value?: unknown, options?: OptionsOf<readonly [], PropTypes["BOOL"]>) {
    super(options);
    this.data = !!value;
  }

  equals(b: this): boolean {
    return this.data === b.data;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    b.data = this.data;
  }

  setValue(val?: boolean): void {
    this.data = !!val;
    super.setValue(val);
  }
}

ToolProperty.internalRegister(BoolProperty);
