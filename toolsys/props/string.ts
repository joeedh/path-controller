import nstructjs from "../../util/struct";
import { ToolPropertyBase, type OptionsOf } from "./base";
import { Access } from "./access";
import { Text } from "./text";

const TEXT_CATEGORIES = [Access, Text] as const;

/** What `StringProperty` and `ReportProperty` do alike with their value. */
abstract class TextProperty<TYPE extends string> extends ToolPropertyBase<
  string,
  TYPE,
  typeof TEXT_CATEGORIES
> {
  static categories = TEXT_CATEGORIES;

  declare text: Text;

  constructor(value?: string, options?: OptionsOf<typeof TEXT_CATEGORIES>) {
    super(options);
    this.setValue(value ?? "");
  }

  calcMemSize(): number {
    return super.calcMemSize() + (this.data !== undefined ? this.data.length * 4 : 0) + 8;
  }

  equals(b: this): boolean {
    return this.data === b.data;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    b.data = this.data;
  }

  getValue(): string {
    return this.data;
  }

  setValue(val: string): void {
    this.data = val;
    super.setValue(val);
  }
}

export class StringProperty extends TextProperty<"string"> {
  static readonly type = "string";
  static STRUCT = nstructjs.inlineRegister(this, `StringProperty { data : string; }`);
}

/** A string that the app shows and the user cannot edit. */
export class ReportProperty extends TextProperty<"report"> {
  static readonly type = "report";
  static STRUCT = nstructjs.inlineRegister(this, `ReportProperty { data : string; }`);
}
