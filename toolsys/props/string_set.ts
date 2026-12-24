import * as util from "../../util/util";
import { PropTypes } from "../toolprop_abstract";
import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import {
  ToolProperty,
  type UtilStringSet,
  type UINameMap,
  type DescriptionMap,
  type IconMap,
  type OptionsOf,
} from "./base";
import { Access } from "./access";
import { StringSet, stringsOf, type StringSetDefinition } from "./items";
import { takeField } from "./saved_fields";

const STRING_SET_CATEGORIES = [Access, StringSet] as const;

/** Like `FlagProperty`, with strings in place of bits. */
export class StringSetProperty extends ToolProperty<
  UtilStringSet,
  PropTypes["STRSET"],
  typeof STRING_SET_CATEGORIES
> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.StringSetProperty {
  value  : iter(string);
  values : iterkeys(string) | this.stringSet.values;
}`
  );
  static PROP_TYPE_ID = PropTypes.STRSET;
  static categories = STRING_SET_CATEGORIES;

  declare stringSet: StringSet;
  value: UtilStringSet;

  constructor(
    value?: StringSetDefinition | null,
    options?: OptionsOf<typeof STRING_SET_CATEGORIES, PropTypes["STRSET"]>
  ) {
    super(options);

    this.value = new util.set() as UtilStringSet;
    if (value !== undefined && value !== null) {
      this.setValue(value);
    }

    this.wasSet = false;
  }

  calcMemSize(): number {
    let tot = super.calcMemSize();

    const { values, descriptions } = this.stringSet;
    for (const k in values) {
      tot += (k.length + 16) * 5;
    }
    for (const k in descriptions) {
      tot += (k.length + descriptions[k].length + 8) * 4;
    }

    return tot + 64;
  }

  equals(b: this): boolean {
    return this.value.equals(b.value);
  }

  /*
   * Values can be a string, undefined/null, or a list/set/object-literal of strings.
   * If destructive is true, then existing set will be cleared.
   * */
  setValue(
    values?: StringSetDefinition | null,
    destructive: boolean = true,
    soft_fail: boolean = true
  ): void {
    let bad = typeof values !== "string";
    bad = bad && typeof values !== "object";
    bad = bad && values !== undefined && values !== null;

    if (bad) {
      if (soft_fail) {
        this.report("Invalid argument to StringSetProperty.prototype.setValue() " + values);
        return;
      } else {
        throw new Error("Invalid argument to StringSetProperty.prototype.setValue() " + values);
      }
    }

    //handle undefined/null
    if (!values) {
      this.value.clear();
    } else if (typeof values === "string") {
      if (destructive) this.value.clear();

      if (!(values in this.stringSet.values)) {
        if (soft_fail) {
          this.report(`"${values}" is not in this StringSetProperty`);
          return;
        } else {
          throw new Error(`"${values}" is not in this StringSetProperty`);
        }
      }

      this.value.add(values);
    } else {
      for (const item of stringsOf(values)) {
        if (!(item in this.stringSet.values)) {
          if (soft_fail) {
            this.report(`"${item}" is not in this StringSetProperty`);
            continue;
          } else {
            throw new Error(`"${item}" is not in this StringSetProperty`);
          }
        }

        this.value.add(item);
      }
    }

    super.setValue(this.value);
  }

  getValue(): UtilStringSet {
    return this.value;
  }

  addIcons2(icons: IconMap | undefined): this {
    this.stringSet.assign({ icons2: icons });
    return this;
  }

  addIcons(icons: IconMap | undefined): this {
    this.stringSet.assign({ icons });
    return this;
  }

  addUINames(map: UINameMap): this {
    this.stringSet.assign({ uiNames: map });
    return this;
  }

  addDescriptions(map: DescriptionMap): this {
    this.stringSet.assign({ descriptions: map });
    return this;
  }

  copyTo(b: this): void {
    super.copyTo(b);

    for (const val of this.value) {
      b.value.add(val);
    }
  }

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT(reader);

    this.stringSet.define(takeField(this, "values") as string[]);
    this.value = new util.set(this.value as any) as UtilStringSet;
  }
}

ToolProperty.internalRegister(StringSetProperty);
