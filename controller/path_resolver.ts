import { IntProperty, ToolPropertyBase } from "../toolsys/toolprop";
import { Vector } from "../toolsys";
import * as parseutil from "../util/parseutil";
import { print_stack } from "../util/util";
import type { DataAPI } from "./controller";
import type { ContextLike, EnclosingProperty, ResolvePathResult } from "./controller_abstract";
import {
  DataFlags,
  DataList,
  DataPath,
  DataPathError,
  DataTypes,
  suggestPropertyKeys,
} from "./controller_base";
import type { DataStruct } from "./data_struct";
import { isBitfield, itemsOf } from "./item_props";

/** Where `mapStructCustom` keeps its callback on a class. */
export const CLS_API_KEY_CUSTOM = Symbol("dp_map_custom");

/** The property `list.length` resolves to, one for each call since the caller may change it. */
function makeLengthProp(): IntProperty {
  const prop = new IntProperty();
  (prop as unknown as { name: string }).name = "length";
  prop.access.readOnly = true;
  return prop;
}

/** The value of a struct member that has a getter of its own. */
function readGetSet(dpath: DataPath, ctx: unknown, owner: unknown, inpath: string): unknown {
  const getSet = dpath.getSet!;
  getSet.ctx = ctx;
  getSet.dataref = owner;
  getSet.datapath = inpath;

  const value = (getSet as unknown as { get(): unknown }).get();
  getSet.ctx = getSet.datapath = getSet.dataref = undefined;
  return value;
}

/**
 * One walk along a path, from left to right. `value` is what the path has reached, `obj` the object
 * that holds it and `parent` the object before that.
 */
export class PathResolver<CTX extends ContextLike> {
  private value: any;
  private obj: any;
  private parent: any;
  private key: string | number | undefined;
  private subkey: string | number | undefined;
  private prop: ToolPropertyBase | DataList | undefined;
  private dpath: DataPath | undefined;
  private enclosing: EnclosingProperty | undefined;

  constructor(
    private readonly api: DataAPI<CTX>,
    private readonly ctx: CTX,
    private readonly inpath: string,
    private readonly ignoreExistence: boolean,
    private readonly parser: parseutil.parser,
    private dstruct: DataStruct | undefined
  ) {
    this.value = this.obj = ctx;
  }

  resolve(): ResolvePathResult {
    const p = this.parser;
    p.input(this.inpath);

    while (!p.at_end()) {
      const name = p.expect("ID") as string;

      this.dpath = this.dstruct!.pathmap[name];
      if (this.dpath === undefined && name === "active" && this.prop instanceof DataList) {
        this.stepToActive(this.prop);
        continue;
      }

      const dpath = this.dpath ?? this.lengthPath(name);
      const dynamicValue = this.enterMember(dpath);
      this.readMember(dpath, dynamicValue);
      this.readSuffix(dpath);
    }

    const prop = this.prop as ToolPropertyBase | undefined;
    if (itemsOf(prop)) {
      // brings the items up to date, as EnumProperty.checkMeta does
      prop!._fire("meta", prop);
    }

    return {
      dpath  : this.dpath!,
      parent : this.parent,
      obj    : this.obj,
      value  : this.value,
      key    : this.key! as string,
      dstruct: this.dstruct!,
      prop,
      subkey : this.subkey,
      ...(this.enclosing === undefined ? {} : { enclosing: this.enclosing }),
    };
  }

  /** `list.active`. It leaves no `dpath`, which callers read as a path that is no member. */
  private stepToActive(list: DataList): void {
    const active = list.getActive(this.api, this.value);
    if (active === undefined && !this.ignoreExistence) {
      throw new DataPathError("no active elem ent for list");
    }

    const key =
      this.value !== undefined && active !== undefined
        ? list.getKey(this.api, this.value, active)
        : undefined;

    this.dstruct = list.getStruct(this.api, this.value, key) as DataStruct | undefined;
    if (this.dstruct === undefined) {
      throw new DataPathError("couldn't get data type for " + this.inpath + "'s element 'active'");
    }

    this.obj = this.value;
    this.value = active;
    this.parser.optional("DOT");
  }

  /** A member for `list.length`, which like `active` stays out of the result's `dpath`. */
  private lengthPath(name: string): DataPath {
    if (name !== "length" || !(this.prop instanceof DataList)) {
      throw new DataPathError(
        `${this.inpath}: unknown property "${name}"` +
          suggestPropertyKeys(name, Object.keys(this.dstruct!.pathmap))
      );
    }

    // throws for a list that has no length
    this.prop.getLength(this.api, this.value);
    return new DataPath("length", "length", makeLengthProp());
  }

  /** Takes on the struct or the property of a member. Returns a dynamic struct's value. */
  private enterMember(dpath: DataPath): unknown {
    if (dpath.type === DataTypes.STRUCT) {
      this.dstruct = dpath.data as DataStruct;
      this.prop = undefined;
      return undefined;
    }
    if (dpath.type === DataTypes.DYNAMIC_STRUCT) {
      this.prop = undefined;
      return this.enterDynamicStruct(dpath);
    }

    this.prop = dpath.data as ToolPropertyBase;
    if (dpath.flag & DataFlags.USE_CUSTOM_PROP_GETTER) {
      this.prop = this.api.getPropOverride(this.ctx, this.inpath, dpath, this.value);
    }
    return undefined;
  }

  private enterDynamicStruct(dpath: DataPath): unknown {
    let value: any;
    let dstruct: DataStruct | undefined;

    if (this.value !== undefined) {
      value =
        dpath.flag & DataFlags.USE_CUSTOM_GETSET
          ? readGetSet(dpath, this.ctx, this.value, this.inpath)
          : this.value[dpath.path];

      if (value !== undefined) {
        const cls = value.constructor;
        dstruct =
          CLS_API_KEY_CUSTOM in cls
            ? cls[CLS_API_KEY_CUSTOM](value, this.api)
            : this.api.mapStruct(cls, false);
      }
      dstruct ??= dpath.data as DataStruct | undefined;
    }

    if (dstruct === undefined) {
      throw new DataPathError("dynamic struct error for path: " + this.inpath);
    }
    this.dstruct = dstruct;
    return value;
  }

  /** Reads a member's value, and moves `obj` and `parent` along to it. */
  private readMember(dpath: DataPath, dynamicValue: unknown): void {
    if (dpath.path.includes(".")) {
      for (const key of dpath.path.split(".")) {
        this.moveTo(key);
        this.requireValue();
        if (this.value !== undefined) {
          this.value = this.value[key.trim()];
        }
      }
      return;
    }

    this.moveTo(dpath.path);
    if (dpath.type === DataTypes.DYNAMIC_STRUCT) {
      this.value = dynamicValue;
    } else if (dpath.flag & DataFlags.USE_CUSTOM_GETSET) {
      this.value =
        dpath.type === DataTypes.PROP && !dpath.getSet
          ? this.readPropGetter(dpath.data as ToolPropertyBase)
          : readGetSet(dpath, this.ctx, this.value, this.inpath);
    } else {
      this.requireValue();
      if (this.value !== undefined && dpath.path !== "") {
        this.value = this.value[dpath.path];
      }
    }
  }

  private moveTo(key: string): void {
    this.parent = this.obj;
    this.obj = this.value;
    this.key = key;
  }

  private requireValue(): void {
    if (this.value === undefined && !this.ignoreExistence) {
      throw new DataPathError("no data for " + this.inpath);
    }
  }

  private readPropGetter(prop: ToolPropertyBase): unknown {
    let value = this.callGetter(prop, this.value, undefined);

    const items = itemsOf(prop);
    if (typeof value === "string" && items) {
      value = items.values[value];
    }
    return value;
  }

  /** `prop.getValue()` as a getter expects to be called, or `failed` if it throws. */
  private callGetter(prop: ToolPropertyBase, owner: unknown, failed: unknown): unknown {
    using execCtx = prop.execWithContext();
    execCtx.ctx = this.ctx;
    execCtx.dataref = owner;
    execCtx.datapath = this.inpath;

    try {
      return prop.getValue();
    } catch (error) {
      print_stack(error as Error);
      return failed;
    }
  }

  /** Reads what follows a member's name: a dot, or a key or item in one of the forms it takes. */
  private readSuffix(dpath: DataPath): void {
    const t = this.parser.peeknext();
    if (t === undefined) {
      return;
    }

    const hasItems = itemsOf(this.prop) !== undefined;
    if (t.type === "DOT") {
      this.parser.next();
      this.enterPropertyStruct(dpath, t.lexpos);
    } else if (t.type === "EQUALS" && hasItems) {
      this.parser.next();
      const item = this.readItem();
      this.value = this.obj[dpath.path] == item;
    } else if (t.type === "AND" && hasItems) {
      this.parser.next();
      const item = this.readItem();
      this.value = !!(this.obj[dpath.path] & item);
    } else if (t.type === "LSBRACKET") {
      this.parser.next();
      if (hasItems) {
        this.readBracketItem(dpath);
      } else if (this.prop instanceof ToolPropertyBase && this.prop.has(Vector)) {
        this.readComponent();
      } else {
        this.readListKey();
      }
    }
  }

  /**
   * Goes on into a property whose value has a struct of its own (a curve). With no value there the
   * path resolves no further.
   */
  private enterPropertyStruct(dpath: DataPath, lexpos: number): void {
    const { prop, value } = this;
    if (dpath.type !== DataTypes.PROP || !prop || value === undefined || value === null) {
      return;
    }

    const sub = this.api.propertyStruct((prop as ToolPropertyBase).type);
    if (sub !== undefined) {
      this.enclosing = {
        dpath,
        prop : prop as ToolPropertyBase,
        owner: this.obj,
        value,
        path : this.inpath.slice(0, lexpos).trim(),
      };
      this.dstruct = sub;
      this.prop = undefined;
    }
  }

  /** The value of an item, which a path gives by name or by value. */
  private readItem(): number {
    const items = itemsOf(this.prop)!;
    const given = this.parser.expect(this.parser.peeknext()?.type === "ID" ? "ID" : "NUM") as
      | string
      | number;

    const item = typeof given === "string" ? items.values[given] : given;
    if (item === undefined) {
      throw new DataPathError("unknown value " + given);
    }

    if (item in items.keys) {
      this.subkey = items.keys[item];
    }
    return item as number;
  }

  /** `mode[ITEM]`, which unlike `=` and `&` reads a property with a getter through it. */
  private readBracketItem(dpath: DataPath): void {
    const item = this.readItem();
    const current =
      dpath.flag & DataFlags.USE_CUSTOM_GETSET
        ? this.callGetter(this.prop as ToolPropertyBase, this.obj, NaN)
        : this.obj
          ? this.obj[dpath.path]
          : 0;

    if (this.obj !== undefined) {
      this.value = isBitfield(this.prop) ? !!((current as number) & item) : current === item;
    } else if (!this.ignoreExistence) {
      throw new DataPathError("no data for path " + this.inpath);
    }
    this.parser.expect("RSBRACKET");
  }

  private readComponent(): void {
    const index = this.parser.expect("NUM") as unknown as number;
    this.parser.expect("RSBRACKET");

    this.subkey = index;
    this.value = this.value[index];
  }

  private readListKey(): void {
    if (this.obj && typeof this.key === "string" && this.key.length > 0) {
      this.obj = this.obj[this.key];
    }

    const t = this.parser.peeknext();
    if (t?.type !== "NUM" && t?.type !== "STRLIT") {
      throw new parseutil.PUTLParseError("Expected list key");
    }
    this.parser.next();
    const key = t.value as string | number;
    this.key = key;
    this.parser.expect("RSBRACKET");

    // TODO: test if we can use the dpath instead
    if (!(this.prop instanceof DataList)) {
      throw new DataPathError("bad property, not a list");
    }

    this.value = this.prop.get(this.api, this.obj, key);
    this.dstruct = this.prop.getStruct(this.api, this.obj, key) as DataStruct | undefined;
    if (!this.dstruct) {
      throw new DataPathError(this.inpath + ": list has no entry " + key);
    }

    this.parser.optional("DOT");
  }
}
