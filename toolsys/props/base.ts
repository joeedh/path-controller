import * as util from "../../util/util";
import { Access, ACCESS_MASK, packAccess, unpackAccess } from "./access";
import type { Category, CategoryClass, CategoryOptions, ValueOf, WithMember } from "./category";
import { FLAG_BITS } from "./flag_bits";
import type { Numeric } from "./numeric";
import { categoriesJSON, fillCategories, isSaved } from "./saved_categories";
import {
  hintMask,
  loadFlat,
  loadSubtype,
  packHints,
  removeFlat,
  savedSubtype,
  unpackHints,
} from "./saved_fields";
import { savedTypeId } from "./type_ids";
import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import type { JSONAny } from "../../controller";

export const TOOLPROP_SCHEMA_VERSION = 3;

declare global {
  interface SymbolConstructor {
    readonly dispose: symbol;
  }
}

export type EnumDef = Record<string, number | string>;
export type FlagsDef = Record<string, number>;
export type IconMap = Record<string, number>;
export type DescriptionMap = Record<string, string>;
export type UINameMap = Record<string, string>;

export type CallbackFn = (this: ToolPropertyBase<unknown>, arg1?: unknown, arg2?: unknown) => void;

export type UtilStringSet = util.set<any>;

export const MakeUINameWordMap: Record<string, string> = {
  sel  : "select",
  unsel: "deselect",
  eid  : "id",
  props: "properties",
  res  : "resource",
};

export class OnceTag {
  cb: CallbackFn;

  constructor(cb: CallbackFn) {
    this.cb = cb;
  }
}

export interface DataAPIExecScope {
  ctx?: unknown;
  dataref?: unknown;
  datapath?: string;
}

export class ExecScopeUsing {
  private oldScope: DataAPIExecScope = {};
  private prop?: DataAPIExecScope;

  init(prop: DataAPIExecScope) {
    this.prop = prop;
    this.oldScope.ctx = prop.ctx;
    this.oldScope.datapath = prop.datapath;
    this.oldScope.dataref = prop.dataref;
    return this;
  }

  public get ctx() {
    return this.prop!.ctx;
  }
  public set ctx(v) {
    this.prop!.ctx = v;
  }

  public get dataref() {
    return this.prop!.dataref;
  }
  public set dataref(v) {
    this.prop!.dataref = v;
  }

  public get datapath() {
    return this.prop!.datapath;
  }
  public set datapath(v) {
    this.prop!.datapath = v;
  }

  [Symbol.dispose]() {
    const prop = this.prop!;
    const oldScope = this.oldScope!;

    prop.ctx = oldScope.ctx;
    prop.datapath = oldScope.datapath;
    prop.dataref = oldScope.dataref;

    execScopeUsingStack._popStack();
  }
}

export class ExecScopeUsingStack extends Array<ExecScopeUsing> {
  depth = 0;

  constructor(size: number) {
    super(size);
    this.length = size;
    for (let i = 0; i < size; i++) {
      this[i] = new ExecScopeUsing();
    }
  }

  withScope(prop: DataAPIExecScope) {
    return this.pushStack().init(prop);
  }

  private pushStack() {
    return this[this.depth++];
  }
  public _popStack() {
    this.depth--;
  }
}
// eslint-disable-next-line no-var
export var execScopeUsingStack = new ExecScopeUsingStack(512);

/** The categories a property owns, by key. */
const members = (prop: object) => prop as Record<string, Category | undefined>;

/** What any property's constructor can be given, besides the fields of its categories. */
export interface PropertyOptions {
  apiname?: string;
  uiname?: string;
  description?: string;
  /** The bits an app keeps in `flag`. What path.ux knows of a property has an option of its own. */
  flag?: number;
  icon?: number;
  /** The icon of the unchecked state. Defaults to `icon`. */
  icon2?: number;
}

/** The options object of a property class whose `static categories` has the type `C`. */
export type OptionsOf<C extends readonly CategoryClass[]> = PropertyOptions &
  CategoryOptions<typeof Access | C[number]>;

/**
 * The base of every property. `T` is the type of the value, and `C` the type of the class's
 * `static categories`.
 */
export class ToolPropertyBase<
  T = unknown,
  TYPE extends string = string,
  C extends readonly CategoryClass[] = readonly CategoryClass[],
> implements DataAPIExecScope {
  // `declare`, because a plain field would hide the accessors that a subclass defines
  declare data: T;
  declare ctx?: unknown;
  /** The tag of the class. Tests of it narrow a `ToolProperty`; `has` works for any property. */
  declare readonly type: TYPE;

  /** The tag of the class, which an app starts with its own name, as in `"myapp.thing"`. */
  static readonly type: string = "";

  /**
   * What this kind of property is. A property owns an instance of each. A subclass that gives
   * its own list includes `Access` in it.
   */
  static categories: readonly CategoryClass[] = [Access];
  /** By category key, the fields that this class starts with a default of its own. */
  static categoryDefaults: Readonly<Record<string, object>> = {};
  declare access: Access;

  static STRUCT = nstructjs.inlineRegister(
    this,
    `
ToolProperty {
  apiname       : string | ""+this.apiname;
  uiname        : string | this.uiname || this.apiname || "";
  description   : string;
  icon          : int;
  icon2         : int;
  wasSet        : bool;
  schemaVersion : int;
  appFlags      : int;
  categories    : array(abstract(toolprop.Category));
}`
  );

  wasSet: boolean;
  apiname: string | undefined;
  uiname: string | undefined;
  description: string | undefined;
  icon: number;
  icon2: number;
  /** The bits of `flag` that no category holds, an app's own among them. */
  private _otherFlags = 0;
  /** Set while a file loads, once it has given the property its categories. */
  declare private _hasLoadedCategories?: boolean;

  schemaVersion = TOOLPROP_SCHEMA_VERSION;

  callbacks: Record<string, (CallbackFn | OnceTag)[]>;

  /* These are used in subclasses but accessed generically */
  update?: Function;
  api_update?: Function;

  // these fields are used by the data api system
  dataref?: unknown;
  datapath?: string;

  constructor(options?: OptionsOf<C>) {
    // the options of the base class, which are there whatever `C` is
    const given: PropertyOptions = options ?? {};
    const cls = this.constructor as typeof ToolPropertyBase;

    this.data = undefined as T;
    this.type = cls.type as TYPE;

    if (!cls.categories.includes(Access)) {
      throw new Error(`${cls.name}.categories must include Access`);
    }
    const categories = cls.categories.map((c) => new c());
    for (let i = 0; i < categories.length; i++) {
      const { key } = cls.categories[i];
      members(this)[key] = categories[i];
      if (key in cls.categoryDefaults) {
        categories[i].load(cls.categoryDefaults[key]);
      }
    }

    //is false if this property still has its default value,
    //i.e. it hasn't been set by the user or anyone else
    this.wasSet = false;

    this.apiname = given.apiname;
    this.uiname = given.uiname ?? "";
    this.description = given.description ?? "";
    this.icon = given.icon ?? -1;
    this.icon2 = given.icon2 ?? this.icon;

    // before the categories' own options, which win over a bit
    if (given.flag !== undefined) {
      this.flag = given.flag | FLAG_BITS.SAVE_LAST_VALUE;
    }
    if (options) {
      for (const category of categories) {
        category.assign(options);
      }
    }

    this.callbacks = {};
  }

  /**
   * `access` and the hints of the categories as one number, which files from before version 3 hold.
   * An app can keep bits of its own here, from `1 << 22` up. Read `access` and `ui` for everything
   * else.
   */
  get flag(): number {
    return packAccess(this.access) | packHints(this) | this._otherFlags;
  }

  set flag(flag: number) {
    unpackAccess(this.access, flag);
    unpackHints(this, flag);
    this._otherFlags = flag & ~(ACCESS_MASK | hintMask(this));
  }

  /** The bits of `flag` that no category holds, which is what a file has of it. */
  get appFlags(): number {
    return this._otherFlags;
  }

  set appFlags(flags: number) {
    this._otherFlags = flags;
  }

  /**
   * The categories that a file holds. Assigning takes the fields that a file had for each category
   * of the class, found by its key. This is an accessor so that a class whose `loadSTRUCT` does not
   * call the one here still loads them.
   */
  get categories(): Category[] {
    return (this.constructor as typeof ToolPropertyBase).categories
      .filter(isSaved)
      .map(({ key }) => members(this)[key]!);
  }

  set categories(saved: Category[]) {
    this._hasLoadedCategories = true;
    for (const { key } of (this.constructor as typeof ToolPropertyBase).categories) {
      const from = saved.find((c) => (c.constructor as unknown as CategoryClass).key === key);
      if (from) {
        members(this)[key]!.takeLoaded(from);
      }
    }
  }

  /**
   * Whether this kind of property has a category. A test with it narrows the property to one with
   * that category's member, and with a value of the category's type.
   */
  has<K extends C[number]>(category: K): this is ToolPropertyBase<ValueOf<K>> & WithMember<K> {
    return (this.constructor as typeof ToolPropertyBase).categories.includes(category);
  }

  /**
   * Validates and optionally transforms arg, see parseArgs in ToolOp.
   * This is used for e.g. enum/flag property parsing.
   */
  parseArg(arg: unknown): unknown {
    // base class
    return arg;
  }

  getUIName() {
    return this.uiname ?? ToolPropertyBase.makeUIName(this.apiname ?? "error");
  }

  /** Get a data api execution context stack ( for use with the using keyword) */
  execWithContext() {
    return execScopeUsingStack.withScope(this);
  }

  static makeUIName(name: string): string {
    const parts: string[] = [""];
    let lastc: string | undefined = undefined;

    const ischar = (c: string): boolean => {
      const code = c.charCodeAt(0);

      let upper = code >= "A".charCodeAt(0);
      upper = upper && code <= "Z".charCodeAt(0);

      let lower = code >= "a".charCodeAt(0);
      lower = lower && code <= "z".charCodeAt(0);

      return upper || lower;
    };

    for (let i = 0; i < name.length; i++) {
      const c = name[i];

      if (c === "_" || c === "-" || c === "$") {
        lastc = c;
        parts.push("");
        continue;
      }

      if (i > 0 && c === c.toUpperCase() && lastc !== lastc!.toUpperCase()) {
        if (ischar(c) && ischar(lastc!)) {
          parts.push("");
        }
      }

      parts[parts.length - 1] += c;
      lastc = c;
    }

    const subst = (word: string): string => {
      if (word in MakeUINameWordMap) {
        return MakeUINameWordMap[word];
      } else {
        return word;
      }
    };

    const result = parts
      .filter((f) => f.trim().length > 0)
      .map((f) => subst(f))
      .map((f) => f[0].toUpperCase() + f.slice(1, f.length).toLowerCase())
      .join(" ")
      .trim();
    return result;
  }

  static calcRelativeStep(step: number, value: number, logBase: number = 1.5): number {
    value = Math.log(Math.abs(value) + 1.0) / Math.log(logBase);
    value = Math.max(value, step);

    console.warn(util.termColor("STEP", "red"), value);
    return value;
  }

  calcMemSize(): number {
    function strlen(s: string | undefined): number {
      //length of string plus an assumed member pointer
      return s !== undefined ? s.length + 8 : 8;
    }

    let tot = 0;

    tot += strlen(this.apiname) + strlen(this.uiname);
    tot += strlen(this.description);

    tot += 11 * 8; //assumed member pointers
    tot += Object.keys(this.callbacks).length * 24;

    return tot;
  }

  equals(b: this): boolean {
    throw new Error("implement me");
  }

  private(): this {
    this.access.private = true;
    this.access.saveLastValue = false;
    return this;
  }

  /** Save property in last value cache.  Now set by default,
   *  to disable use .ignoreLastValue().
   */
  saveLastValue(): this {
    this.access.saveLastValue = true;
    return this;
  }

  ignoreLastValue(): this {
    this.access.saveLastValue = false;
    return this;
  }

  report(...args: unknown[]): void {
    console.warn(...args);
  }

  _fire(type: string, arg1?: unknown, arg2?: unknown): this {
    if (this.callbacks[type] === undefined) {
      return this;
    }

    let stack = this.callbacks[type];
    stack = stack.concat([]); //copy

    for (let i = 0; i < stack.length; i++) {
      const cb = stack[i];

      if (cb instanceof OnceTag) {
        let j = i;

        //remove callback;
        while (j < stack.length - 1) {
          stack[j] = stack[j + 1];
          j++;
        }

        (stack as (CallbackFn | OnceTag | undefined)[])[j] = undefined;
        stack.length--;

        i--;

        cb.cb.call(this, arg1, arg2);
      } else {
        cb.call(this, arg1, arg2);
      }
    }

    return this;
  }

  clearEventCallbacks(): this {
    this.callbacks = {};
    return this;
  }

  once(type: string, cb: CallbackFn): this {
    if (this.callbacks[type] === undefined) {
      this.callbacks[type] = [];
    }

    //check if cb is already in callback list inside a OnceTag
    for (const cb2 of this.callbacks[type]) {
      if (cb2 instanceof OnceTag && cb2.cb === cb) {
        return this;
      }
    }

    const tag = new OnceTag(cb);

    this.callbacks[type].push(tag);

    return this;
  }

  on(type: string, cb: CallbackFn): this {
    if (this.callbacks[type] === undefined) {
      this.callbacks[type] = [];
    }

    this.callbacks[type].push(cb);
    return this;
  }

  off(type: string, cb: CallbackFn): this {
    (this.callbacks[type] as unknown as CallbackFn[]).remove(cb);
    return this;
  }

  toJSON(): JSONAny {
    const numeric = members(this).numeric as Numeric | undefined;
    return {
      type       : savedTypeId(this.type),
      subtype    : savedSubtype(this),
      apiname    : this.apiname,
      uiname     : this.uiname,
      description: this.description,
      flag       : this.flag,
      icon       : this.icon,
      data       : this.data,
      range      : numeric?.range,
      uiRange    : numeric?.uiRange,
      step       : numeric?.step ?? 0.05,
    };
  }

  loadJSON(obj: Record<string, unknown>): this {
    loadSubtype(this, obj.subtype);
    this.apiname = obj.apiname as string | undefined;
    this.uiname = obj.uiname as string | undefined;
    this.description = obj.description as string | undefined;
    this.flag = obj.flag as number;
    this.icon = obj.icon as number;
    this.data = obj.data as T;

    return this;
  }

  getValue(): T {
    return this.data as T;
  }

  /** Marks the property set and fires `change`. Every subclass stores the value before
   * chaining here, so the argument a listener receives is read back through `getValue`. */
  setValue(val?: T): void {
    if (this.constructor === ToolPropertyBase) {
      throw new Error("implement me!");
    }

    this.wasSet = true;
    this._fire("change", this.getValue());
  }

  copyTo(b: ToolPropertyBase<T, TYPE>): void {
    b.apiname = this.apiname;

    b.uiname = this.uiname;
    b.description = this.description;
    b.icon = this.icon;
    b.icon2 = this.icon2;

    b._otherFlags = this._otherFlags;
    for (const { key } of (this.constructor as typeof ToolPropertyBase).categories) {
      const target = members(b)[key];
      if (target) {
        members(this)[key]!.copyTo(target);
      }
    }

    for (const k in this.callbacks) {
      b.callbacks[k] = this.callbacks[k];
    }
  }

  copy(): ToolPropertyBase<T, TYPE> {
    //default copy method
    const ret = new (this.constructor as any)();

    this.copyTo(ret as this);

    return ret as this;
  }

  loadSTRUCT(reader: StructReader<this>): void {
    const cls = this.constructor as typeof ToolPropertyBase & nstructjs.StructableClass;
    reader(this);

    // the shape says which layout the file has, since `schemaVersion` can be missing or wrong
    if (typeof (this.type as unknown) === "number") {
      const record = this as unknown as Record<string, unknown>;
      loadFlat(this, record);
      removeFlat(this, record);
      // the file had a number for it
      (this as { type: string }).type = cls.type;
    } else if (!this._hasLoadedCategories) {
      throw new Error(
        `${cls.structName} was read from JSON that has no \`categories\`. JSON from before version 3 ` +
          "goes through nstructjs.migrateJSON first, or is read with the struct scripts of its file."
      );
    }
    delete this._hasLoadedCategories;
    this.schemaVersion = TOOLPROP_SCHEMA_VERSION;

    // An unset name is written through ""+, so it arrives as the string "undefined". A widget
    // labelling itself from uiname would print that word.
    if (this.apiname === "undefined") {
      this.apiname = undefined;
    }

    if (this.uiname === "undefined") {
      this.uiname = undefined;
    }
  }

  static getVersionSTRUCT(jsonOrProp: JSONAny): number {
    return (jsonOrProp.schemaVersion as number) ?? 0;
  }
  static migrateSTRUCT(
    schemaVersion: number,
    jsonOrProp: JSONAny,
    migrate: nstructjs.StructMigrateFinisher
  ) {
    // a property read from binary comes here after `loadSTRUCT`, which did all of this
    if (!(jsonOrProp instanceof ToolPropertyBase)) {
      const { newSTRUCT } = this as unknown as { newSTRUCT(reader: () => void): ToolPropertyBase };
      const current = newSTRUCT.call(this, () => {});

      if (jsonOrProp.categories) {
        fillCategories(jsonOrProp.categories, current.categories);
      } else {
        loadFlat(current, jsonOrProp);
        removeFlat(current, jsonOrProp);
        jsonOrProp.appFlags = current.appFlags;
        jsonOrProp.categories = categoriesJSON(current.categories);
      }
    }
    migrate();
    jsonOrProp.schemaVersion = TOOLPROP_SCHEMA_VERSION;
  }
}
