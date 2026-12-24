import * as util from "../../util/util";
import { PropTypes } from "../toolprop_abstract";
import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import {
  ToolProperty,
  type CallbackFn,
  type UINameMap,
  type DescriptionMap,
  type IconMap,
  type OptionsOf,
} from "./base";
import { Access } from "./access";
import type { CategoryClass } from "./category";
import { Bitfield, Enum, type EnumDefinition, type EnumItemOptions } from "./items";
import { takeField } from "./saved_fields";

export class EnumKeyPair {
  static loadMap<
    KEY extends string | number, //
    VALUE extends string | number,
  >(obj: EnumKeyPair[] | undefined): Record<KEY, VALUE> {
    if (!obj) {
      return {} as Record<KEY, VALUE>;
    }

    const ret: Record<KEY, VALUE> = {} as Record<KEY, VALUE>;
    for (const k of obj) {
      ret[k.key as KEY] = k.val as VALUE;
    }

    return ret;
  }

  static saveMap(obj: Record<string, string | number> | undefined): EnumKeyPair[] {
    obj = obj === undefined ? {} : obj;
    const ret: EnumKeyPair[] = [];

    for (const k in obj) {
      ret.push(new EnumKeyPair(k, obj[k]));
    }

    return ret;
  }

  static STRUCT: string;

  key: string | number;
  val: string | number;
  key_is_int: boolean;
  val_is_int: boolean;

  constructor(key?: string | number | boolean, val?: string | number | boolean) {
    this.key = "" + key;
    this.val = "" + val;
    this.key_is_int = typeof key === "number" || typeof key === "boolean";
    this.val_is_int = typeof val === "number" || typeof val === "boolean";
  }

  loadSTRUCT(reader: StructReader<this>): void {
    reader(this);

    if (this.val_is_int) {
      this.val = parseInt(this.val as string);
    }

    if (this.key_is_int) {
      this.key = parseInt(this.key as string);
    }
  }
}

EnumKeyPair.STRUCT = `
EnumKeyPair {
  key        : string;
  val        : string;
  key_is_int : bool;
  val_is_int : bool;
}
`;
nstructjs.register(EnumKeyPair);

/** What the scripts of the two classes below share. */
const ITEMS_SCRIPT = `
  data            : string             | ""+this.data;
  data_is_int     : bool               | this._is_data_int();
  _keys           : array(EnumKeyPair) | this._saveMap(this.enum.keys);
  _values         : array(EnumKeyPair) | this._saveMap(this.enum.values);
  _ui_value_names : array(EnumKeyPair) | this._saveMap(this.enum.uiNames);
  _iconmap        : array(EnumKeyPair) | this._saveMap(this.enum.icons);
  _iconmap2       : array(EnumKeyPair) | this._saveMap(this.enum.icons2);
  _descriptions   : array(EnumKeyPair) | this._saveMap(this.enum.descriptions);
  _given          : array(string)      | Array.from(this.enum.given);
`;

/** The options of a property with items, whose values have the type `VALUE`. */
type ItemPropertyOptions<
  C extends readonly CategoryClass[],
  TYPE extends number,
  VALUE extends string | number,
> = Omit<OptionsOf<C, TYPE>, "enum"> & Pick<EnumItemOptions<VALUE>, "enum">;

/** What `EnumProperty` and `FlagProperty` do alike with their items. */
abstract class ItemProperty<
  TYPE extends number,
  VALUE extends string | number,
  C extends readonly CategoryClass[],
> extends ToolProperty<VALUE, TYPE, C> {
  declare enum: Enum<VALUE>;

  /** `value` is a key or a value of the enum, and defaults to its first item. */
  constructor(value?: string | number, options?: ItemPropertyOptions<C, TYPE, VALUE>) {
    super(options as OptionsOf<C, TYPE> | undefined);

    const definition = options?.enum;
    if (definition === undefined) {
      return;
    }

    if (value !== undefined) {
      this.setValue(value as VALUE);
    } else {
      const keys = Array.isArray(definition) ? definition : Object.keys(this.enum.values);
      this.data = keys[0] as VALUE;
    }
    this.wasSet = false;
  }

  parseArg(arg: unknown): unknown {
    if (typeof arg === "string") {
      if (!(arg in this.enum.values)) {
        throw new Error(`unknown key ${arg}`);
      }
      arg = this.enum.values[arg];
    }
    return arg;
  }

  /**
   * Gives a callback that keeps the items up to date. It is called before they are used, and
   * should call `updateDefinition` on the property it is given.
   */
  dynamicMeta(metaCB: CallbackFn): this {
    this.on("meta", metaCB);
    return this;
  }

  checkMeta(): void {
    this._fire("meta", this);
  }

  calcHash(digest: util.HashDigest = new util.HashDigest()): number {
    this.checkMeta();
    const { keys } = this.enum;
    for (const value in keys) {
      digest.add(value);
      digest.add(keys[value]);
    }

    return digest.get();
  }

  /** Replaces the items, with another property's or with the ones of a definition. */
  updateDefinition(
    source: (ToolProperty & { enum: Enum }) | EnumDefinition<string | number>
  ): this {
    if (source instanceof ToolProperty) {
      this.enum.load(source.enum as Enum<VALUE>);
    } else {
      this.enum.define(source as EnumDefinition<VALUE>);
    }

    this._fire("metaChange", this);
    return this;
  }

  calcMemSize(): number {
    this.checkMeta();
    const { values, descriptions } = this.enum;
    let tot = super.calcMemSize();

    for (const k in values) {
      tot += (k.length * 4 + 16) * 4;
    }
    for (const k in descriptions) {
      tot += (k.length + descriptions[k].length) * 4;
    }

    return tot + 64;
  }

  equals(b: this): boolean {
    return this.getValue() === b.getValue();
  }

  addUINames(map: UINameMap): this {
    this.enum.assign({ uiNames: map });
    return this;
  }

  addDescriptions(map: DescriptionMap): this {
    this.enum.describe(map);
    return this;
  }

  addIcons2(icons: IconMap): this {
    this.enum.assign({ icons2: icons });
    return this;
  }

  addIcons(icons: IconMap): this {
    this.enum.assign({ icons });
    return this;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    b.data = this.data;

    // copy meta event handlers
    b.callbacks.meta = Array.from(this.callbacks.meta ?? []);
    b.update = this.update;
    b.api_update = this.api_update;
  }

  copy(): this {
    return super.copy() as this;
  }

  getValue(): VALUE {
    const { values } = this.enum;
    return this.data in values ? values[this.data as string] : this.data;
  }

  setValue(val?: VALUE): void {
    this.checkMeta();
    if (val === undefined) return;

    const { keys, values } = this.enum;
    if (!(val in values) && val in keys) val = keys[val] as VALUE;
    if (!(val in values)) {
      this.report("Invalid value for enum!", val, values);
      return;
    }

    this.data = val;

    //fire events
    super.setValue(val);
  }

  // needed by the STRUCT scripts
  _saveMap(map: Record<string, string | number>): EnumKeyPair[] {
    return EnumKeyPair.saveMap(map);
  }

  _is_data_int(): boolean {
    return typeof this.data === "number";
  }

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT(reader);

    const takeMap = <T extends string | number>(name: string) =>
      EnumKeyPair.loadMap<string, T>(takeField(this, name) as EnumKeyPair[] | undefined);

    const descriptions = takeMap<string>("_descriptions");
    // a file saved before the marks were kept: a description the same as the name made from
    // its key is taken as filled
    const given =
      (takeField(this, "_given") as string[] | undefined) ??
      Object.keys(descriptions).filter((k) => descriptions[k] !== ToolProperty.makeUIName(k));

    this.enum.load({
      descriptions,
      given  : new Set(given),
      keys   : takeMap<string>("_keys"),
      values : takeMap<VALUE>("_values"),
      uiNames: takeMap<string>("_ui_value_names"),
      icons  : takeMap<number>("_iconmap"),
      icons2 : takeMap<number>("_iconmap2"),
    });

    if (takeField(this, "data_is_int")) {
      this.data = parseInt(this.data as string) as VALUE;
    } else if (this.data in this.enum.keys) {
      this.data = this.enum.keys[this.data] as VALUE;
    }
  }
}

const ENUM_CATEGORIES = [Access, Enum] as const;

/** One of a set of items. */
export class EnumProperty<VALUE extends string | number = string | number> extends ItemProperty<
  PropTypes["ENUM"],
  VALUE,
  typeof ENUM_CATEGORIES
> {
  static PROP_TYPE_ID = PropTypes["ENUM"];
  static STRUCT = nstructjs.inlineRegister(this, `EnumProperty { ${ITEMS_SCRIPT} }`);
  static categories = ENUM_CATEGORIES;
}
ToolProperty.internalRegister(EnumProperty);

const FLAG_CATEGORIES = [Access, Enum, Bitfield] as const;

/** Any number of a set of items at once, as the bits of a number. */
export class FlagProperty extends ItemProperty<PropTypes["FLAG"], number, typeof FLAG_CATEGORIES> {
  static PROP_TYPE_ID = PropTypes["FLAG"];
  static STRUCT = nstructjs.inlineRegister(this, `FlagProperty { ${ITEMS_SCRIPT} }`);
  static categories = FLAG_CATEGORIES;

  declare bitfield: Bitfield;

  setValue(bitmask?: string | number): void {
    this.checkMeta();
    this.data = bitmask as number;

    //do not trigger EnumProperty's setValue
    ToolProperty.prototype.setValue.call(this, bitmask as number);
  }

  /** A flag argument may name several bits at once, e.g. `"VERTEX|HANDLE"`. */
  parseArg(arg: unknown): unknown {
    if (typeof arg === "string" && arg.includes("|")) {
      let mask = 0;

      for (const part of arg.split("|")) {
        const key = part.trim();

        if (!(key in this.enum.values)) {
          throw new Error(`unknown key ${key}`);
        }

        mask |= this.enum.values[key];
      }

      return mask;
    }

    return super.parseArg(arg);
  }
}

ToolProperty.internalRegister(FlagProperty);
