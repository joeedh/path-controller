import nstructjs from "../../util/struct";
import { ToolPropertyBase, type OptionsOf } from "./base";

export class BoolProperty extends ToolPropertyBase<boolean, "bool"> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.BoolProperty {
  data : bool;
}
`
  );
  static readonly type = "bool";

  constructor(value?: unknown, options?: OptionsOf<readonly []>) {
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
