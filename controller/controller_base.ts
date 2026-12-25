import { Quat, Vector2, Vector3, Vector4 } from "../util/vectormath";
import * as toolprop from "../toolsys/toolprop";
import { cachering } from "../util/util";
import { ToolPropertyBase } from "../toolsys/toolprop";
import type { DataAPI, DataStruct } from "./controller";
import type { ContextLike, ModelInterface } from "./controller_abstract";
import type { Access, Enum, Numeric, UnitSpec } from "../toolsys/toolprop";

declare global {
  interface PathUXDebug {
    datapaths?: boolean;
  }
}

export const DataFlags = {
  READ_ONLY              : 1,
  USE_CUSTOM_GETSET      : 2,
  USE_FULL_UNDO          : 4, //DataPathSetOp in controller_ops.js saves/loads entire file for undo/redo
  USE_CUSTOM_PROP_GETTER : 8,
  USE_EVAL_MASS_SET_PATHS: 16,
} as const;

export const DataTypes = {
  STRUCT        : 0,
  DYNAMIC_STRUCT: 1,
  PROP          : 2,
  ARRAY         : 3,
} as const;

type DataTypeValue = (typeof DataTypes)[keyof typeof DataTypes];
export type CallbackThis<
  DATAREF,
  CTX extends ContextLike = ContextLike,
  T = unknown,
> = ToolPropertyBase<T> & { dataref: DATAREF; ctx: CTX; datactx: CTX; datapath: string };

/**
 * Extended ToolProperty interface covering methods on various subclasses
 * (FloatProperty, EnumProperty, VecProperty, etc.) that DataPath uses
 * via its fluent builder pattern. These methods exist at runtime but live
 * on subclasses rather than the ToolProperty base class.
 */
export interface DataPathToolProperty extends ToolPropertyBase {
  /* Narrow nullable base-class fields for builder usage */
  uiname: string;
  description: string;

  addIcons(iconmap: Record<string, number>): void;
  addIcons2(iconmap: Record<string, number>): void;
  addDescriptions(map: Record<string, string>): void;
  addUINames(map: Record<string, string>): void;
  dynamicMeta(metaCB: (prop: ToolPropertyBase) => void): this;
  _getValue?: () => unknown;
  _setValue?: (val: unknown) => void;
}

/** The categories that the builder methods of `DataPath` write to. */
interface PropertyCategories {
  access?: Access;
  numeric?: Numeric;
  units?: UnitSpec;
  enum?: Enum;
}

const propCacheRings = new Map<unknown, cachering<ToolPropertyBase>>();

/**
 * A property of the class `cls` to use for a moment. There are 32 for each class, handed out in
 * turn, so one holds what its last user left in it.
 */
export function getTempProp<P extends ToolPropertyBase>(cls: new () => P): P {
  let ring = propCacheRings.get(cls);
  if (!ring) {
    ring = cachering.fromConstructor<ToolPropertyBase>(cls, 32);
    propCacheRings.set(cls, ring);
  }

  return ring.next() as P;
}

export class DataPathError extends Error {}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let cur = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) {
    prev[j] = j;
  }
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/**
 * Build a human/agent-friendly suffix for an "unknown property" error: the
 * closest matching keys (by edit distance) plus the full list of valid keys at
 * the failing path segment, so a wrong path string can be self-corrected.
 */
export function suggestPropertyKeys(key: string, available: string[]): string {
  if (available.length === 0) {
    return " (no properties are defined on this struct)";
  }

  const ranked = available
    .map((k) => ({ k, d: editDistance(key.toLowerCase(), k.toLowerCase()) }))
    .sort((a, b) => a.d - b.d);

  const near = ranked
    .filter((r) => r.d <= Math.max(2, Math.ceil(key.length / 2)))
    .slice(0, 3)
    .map((r) => r.k);

  let msg = "";
  if (near.length) {
    msg += ` (did you mean ${near.map((k) => `"${k}"`).join(", ")}?)`;
  }
  const all = available.slice().sort();
  const shown = all.slice(0, 30);
  msg += ` available: ${shown.join(", ")}${all.length > shown.length ? ", …" : ""}`;
  return msg;
}

/** The value class of a vector or quaternion property, by the property's `type`. */
export function getVecClass(
  proptype: string
): typeof Vector2 | typeof Vector3 | typeof Vector4 | typeof Quat {
  switch (proptype) {
    case "vec2":
      return Vector2;
    case "vec3":
      return Vector3;
    case "vec4":
      return Vector4;
    case "quat":
      return Quat;
    default:
      throw new Error("bad prop type " + proptype);
  }
}

interface DataPathGetSet {
  get: ((this: ToolPropertyBase) => unknown) | undefined;
  set: ((this: ToolPropertyBase, val: unknown) => void) | undefined;
  dataref: unknown;
  datapath: string | undefined;
  ctx: unknown;
}

export class DataPath<CTX extends ContextLike = ContextLike, T = unknown, OWNER_TYPE = unknown> {
  type: DataTypeValue;
  data: DataPathToolProperty | DataList | DataStruct<CTX>;
  apiname: string;
  path: string;
  flag: number;
  struct: unknown;
  parent?: unknown;
  propGetter?: (prop: ToolPropertyBase) => void;
  getSet?: DataPathGetSet;
  ui_name_get?: (this: ToolPropertyBase) => string;
  // used by dynamicStruct and lists to check if a given struct is valid
  // if empty all structs are considered valid
  validStructs: DataStruct<CTX>[] = [];

  constructor(
    path?: string,
    apiname?: string,
    prop?: ToolPropertyBase | DataList,
    type: DataTypeValue = DataTypes.PROP
  ) {
    this.type = type;
    this.data = prop as DataPathToolProperty;
    this.apiname = apiname!;
    this.path = path!;
    this.flag = 0;
    this.struct = undefined;

    if (type === DataTypes.PROP && this.data && ("" + this.data.uiname).trim().length === 0) {
      this.data.uiname = ToolPropertyBase.makeUIName(apiname!) as unknown as string;
    }
  }

  /**
   * Provide a callback to update an enum or flags property dynamically
   * Callback should call enumProp.updateDefinition to update the property.
   *
   * @param metaCB: (enumProp: EnumProperty|FlagsProperty) => void
   */
  dynamicMeta(metaCB: (prop: ToolPropertyBase) => void): this {
    (this.data as DataPathToolProperty).dynamicMeta(metaCB);
    return this;
  }

  /** The categories of the property, each missing where it has none. A list has none at all. */
  private get categories(): PropertyCategories {
    return this.data as PropertyCategories;
  }

  /** enable arbitrary code expressions in mass set path */
  evalMassSetFilter(): this {
    this.flag |= DataFlags.USE_EVAL_MASS_SET_PATHS;
    return this;
  }

  copy(): DataPath {
    const ret = new DataPath();

    ret.validStructs = this.validStructs.slice(0);
    ret.flag = this.flag;
    ret.type = this.type;
    ret.data = this.data;
    ret.apiname = this.apiname;
    ret.path = this.path;
    ret.struct = this.struct;

    return ret;
  }

  /** this property should not be treated as something
   *  that should be kept track off in the undo stack*/
  noUndo(): this {
    this.categories.access?.assign({ undo: false });
    return this;
  }

  setProp(prop: ToolPropertyBase): void {
    this.data = prop as DataPathToolProperty;
  }

  readOnly(): this {
    this.flag |= DataFlags.READ_ONLY;

    this.categories.access?.assign({ readOnly: true });
    return this;
  }

  read_only(): this {
    console.warn("DataPath.read_only is deprecated; use readOnly");
    return this.readOnly();
  }

  /** used to override tool property settings,
   *  e.g. ranges, units, etc; returns a
   *  base class instance of ToolProperty.
   *
   *  The this context points to the original ToolProperty and contains
   *  a few useful references:
   *
   *  this.dataref - an object instance of this struct type
   *  this.ctx - a context
   *
   *  callback takes one argument, a new (freshly copied of original)
   *  tool property to modify
   *
   * */
  customPropCallback(callback: (prop: ToolPropertyBase) => void): this {
    this.flag |= DataFlags.USE_CUSTOM_PROP_GETTER;
    this.propGetter = callback;

    return this;
  }

  /**
   *
   * For the callbacks 'this' points to an internal ToolProperty;
   * Referencing object lives in 'this.dataref'; calling context in 'this.ctx';
   * and the datapath is 'this.datapath'
   **/
  customGetSet<DATAREF = OWNER_TYPE>(
    get: ((this: CallbackThis<DATAREF, CTX, T>) => T) | undefined,
    set: ((this: CallbackThis<DATAREF, CTX, T>, val: T) => void) | undefined
  ): this {
    this.flag |= DataFlags.USE_CUSTOM_GETSET;

    if (this.type !== DataTypes.DYNAMIC_STRUCT && this.type !== DataTypes.STRUCT) {
      const data = this.data as DataPathToolProperty;
      data._getValue = data.getValue;
      data._setValue = data.setValue;

      if (get) data.getValue = get;

      if (set) data.setValue = set;
    } else {
      this.getSet = {
        get,
        set,
      } as DataPathGetSet;

      this.getSet.dataref = undefined;
      this.getSet.datapath = undefined;
      this.getSet.ctx = undefined;
    }

    return this;
  }

  customSet<DATAREF = OWNER_TYPE>(
    set: ((this: CallbackThis<DATAREF, CTX, T>, val: T) => void) | undefined
  ): this {
    this.customGetSet(undefined, set);
    return this;
  }

  customGet<DATAREF = OWNER_TYPE>(
    get: ((this: CallbackThis<DATAREF, CTX, T>) => T) | undefined
  ): this {
    this.customGetSet(get, undefined);
    return this;
  }

  /**db will be executed with underlying data object
   that contains this path in 'this.dataref'

   main event is 'change'
   */
  on<DATAREF = OWNER_TYPE>(
    type: string,
    cb: (this: CallbackThis<DATAREF, CTX, T>, val?: T, arg2?: unknown) => void
  ): this {
    if (this.type == DataTypes.PROP) {
      (this.data as DataPathToolProperty).on(type, cb as toolprop.CallbackFn);
    } else {
      throw new Error("invalid call to DataPath.on");
    }

    return this;
  }

  off(type: string, cb: (...args: unknown[]) => void): void {
    if (this.type === DataTypes.PROP) {
      (this.data as DataPathToolProperty).off(type, cb);
    }
  }

  simpleSlider(): this {
    this.categories.numeric?.ui.assign({ sliderStyle: "simple" });
    return this;
  }

  rollerSlider(): this {
    this.categories.numeric?.ui.assign({ sliderStyle: "roller" });
    return this;
  }

  checkStrip(state: boolean = true): this {
    this.categories.enum?.ui.assign({ checkboxes: state });
    return this;
  }

  noUnits(): this {
    this.baseUnit("none");
    this.displayUnit("none");
    return this;
  }

  baseUnit(unit: string): this {
    (this.data as DataPathToolProperty).setBaseUnit(unit);
    return this;
  }

  displayUnit(unit: string): this {
    (this.data as DataPathToolProperty).setDisplayUnit(unit);
    return this;
  }

  unit(unit: string): this {
    return this.baseUnit(unit).displayUnit(unit);
  }

  editAsBaseUnit(): this {
    this.categories.units?.ui.assign({ editAsBaseUnit: true });
    return this;
  }

  range(min: number, max: number): this {
    (this.data as DataPathToolProperty).setRange(min, max);
    return this;
  }

  uiRange(min: number, max: number): this {
    (this.data as DataPathToolProperty).setUIRange(min, max);
    return this;
  }

  decimalPlaces(n: number): this {
    (this.data as DataPathToolProperty).setDecimalPlaces(n);
    return this;
  }

  sliderDisplayExp(f: number): this {
    (this.data as DataPathToolProperty).setSliderDisplayExp(f);
    return this;
  }

  /**
   * like other callbacks (until I refactor it),
   * func will be called with a mysterious object that stores
   * the following properties:
   *
   * this.dataref  : owning object reference
   * this.datactx  : ctx
   * this.datapath : datapath
   * */
  uiNameGetter(func: (this: ToolPropertyBase) => string): this {
    this.ui_name_get = func;
    return this;
  }

  expRate(exp: number): this {
    (this.data as DataPathToolProperty).setExpRate(exp);
    return this;
  }

  slideSpeed(speed: number): this {
    (this.data as DataPathToolProperty).setSlideSpeed(speed);
    return this;
  }

  /**adds a slider for moving vector component sliders simultaneously*/
  uniformSlider(state: boolean = true): this {
    (this.data as DataPathToolProperty).uniformSlider(state);

    return this;
  }

  radix(r: number): this {
    (this.data as DataPathToolProperty).setRadix(r);
    return this;
  }

  relativeStep(s: number): this {
    (this.data as DataPathToolProperty).setRelativeStep(s);
    return this;
  }

  step(s: number): this {
    (this.data as DataPathToolProperty).setStep(s);
    return this;
  }

  /**
   *
   * Tell DataPathSetOp to save/load entire app state for undo/redo
   *
   * */
  fullSaveUndo(): this {
    this.flag |= DataFlags.USE_FULL_UNDO;
    return this;
  }

  icon(i: number): this {
    (this.data as DataPathToolProperty).setIcon(i);
    return this;
  }

  icon2(i: number): this {
    (this.data as DataPathToolProperty).setIcon2(i);
    return this;
  }

  icons(icons: Record<string, number>): this {
    //for enum/flag properties
    (this.data as DataPathToolProperty).addIcons(icons);
    return this;
  }

  /** secondary icons (e.g. disabled states) */
  icons2(icons: Record<string, number>): this {
    (this.data as DataPathToolProperty).addIcons2(icons);
    return this;
  }

  descriptions(description_map: Record<string, string>): this {
    //for enum/flag properties
    (this.data as DataPathToolProperty).addDescriptions(description_map);
    return this;
  }

  uiNames(uinames: Record<string, string>): this {
    (this.data as DataPathToolProperty).addUINames(uinames);
    return this;
  }

  description(d: string): this {
    (this.data as DataPathToolProperty).description = d;
    return this;
  }
}

export const StructFlags = {
  NO_UNDO: 1, //struct and its child structs can't participate in undo
  //via the DataPathToolOp
} as const;

export interface ListIFace<
  DataAPIType extends ModelInterface = ModelInterface,
  ListType = any,
  KeyType = any,
  ValType = any,
> {
  getStruct(api: DataAPIType, list: ListType, key: KeyType): DataStruct | undefined;
  get(api: DataAPIType, list: ListType, key: KeyType): ValType;
  getKey(api: DataAPIType, list: ListType, obj: ValType): any;
  getActive?(api: DataAPIType, list: ListType): ValType | undefined;
  setActive?(api: DataAPIType, list: ListType, val: ValType): void;
  set?(api: DataAPIType, list: ListType, key: KeyType, val: ValType): void;
  getIter?(api: DataAPIType, list: ListType): Iterable<ValType>;
  filter?(api: DataAPIType, list: ListType, filter: number | string): Iterable<ValType>;
  getLength(api: DataAPIType, list: ListType): number;

  /**
   * Optional change-detection hook. Return an integer that increments whenever
   * the list mutates structurally (items added/removed/reordered) OR the active
   * element changes. Consumers (e.g. the ListBox widget) read this O(1) each
   * frame and only rebuild when it changes. Lists that don't implement it are
   * change-detected by a slower O(n) key diff instead, so this is purely an
   * opt-in optimization.
   */
  getVersion?(api: DataAPIType, list: ListType): number | undefined;
}

//second form of list interface
export type ListFuncs<
  DataAPIType extends ModelInterface = ModelInterface,
  ListType = any,
  KeyType = any,
  ObjType = any,
  CTX extends ContextLike = ContextLike,
> = (
  | Required<ListIFace<DataAPIType, ListType, KeyType, ObjType>>[keyof ListIFace]
  | ((api: ModelInterface<CTX>, list: ListType, key: KeyType, val: ObjType) => void)
)[];

type ListCallback = (...args: any[]) => any;
type ListCallbackMap = Record<string, ListCallback>;

export class DataList<
  DataAPIType extends ModelInterface = ModelInterface,
  ListType = any,
  KeyType = any,
  ValType = any,
  CTX extends ContextLike = ContextLike,
> implements ListIFace<DataAPIType, ListType, KeyType, ValType> {
  cb: ListCallbackMap;

  // XXX
  constructor(callbacks: any) {
    if (callbacks === undefined) {
      throw new DataPathError("missing callbacks argument to DataList");
    }

    this.cb = {};

    if (typeof callbacks === "object" && !Array.isArray(callbacks)) {
      for (const k in callbacks) {
        this.cb[k] = callbacks[k];
      }
    } else {
      for (const cb of callbacks) {
        this.cb[cb.name] = cb;
      }
    }
  }

  /**
   Generic list API.

   * Callbacks is an array of name functions, like so:
   - function getStruct(api, list, key) //return DataStruct type of object in key, key is optional if omitted return base type of all objects?
   - function get(api, list, key)
   - function set(api, list, key, val) //this one has default behavior: list[key] = val
   - function getLength(api, list)
   - function getActive(api, list)
   - function setActive(api, list, key)
   - function getIter(api, list)
   - function getKey(api, list, object) returns object's key in this list, either a string or a number
   * */

  copy(): DataList {
    const ret = new DataList([this.cb.get]);

    for (const k in this.cb) {
      ret.cb[k] = this.cb[k];
    }

    return ret;
  }

  get(api: DataAPIType, list: ListType, key: KeyType): ValType {
    return this.cb.get(api, list, key);
  }

  getLength(api: DataAPIType, list: ListType): number {
    this._check("getLength");
    return this.cb.getLength(api, list);
  }

  _check(cb: string): void {
    if (!(cb in this.cb)) {
      throw new DataPathError(cb + " not supported by this list");
    }
  }

  set(api: DataAPIType, list: ListType, key: KeyType, val: ValType): void {
    if (this.cb.set !== undefined) {
      this.cb.set(api, list, key, val);
    }
  }

  getIter(api: DataAPIType, list: ListType): Iterable<ValType> {
    this._check("getIter");
    return this.cb.getIter(api, list);
  }

  filter(api: DataAPIType, list: ListType, filter: number | string): Iterable<ValType> {
    this._check("filter");
    return this.cb.filter(api, list, filter);
  }

  getActive(api: DataAPIType, list: ListType): ValType | undefined {
    this._check("getActive");
    return this.cb.getActive(api, list);
  }

  setActive(api: DataAPIType, list: ListType, value: ValType): void {
    this._check("setActive");
    this.cb.setActive(api, list, value);
  }

  getKey(api: DataAPIType, list: ListType, value: ValType): string | number | undefined {
    this._check("getKey");
    return this.cb.getKey(api, list, value);
  }

  getVersion(api: DataAPIType, list: ListType): number | undefined {
    return this.cb.getVersion !== undefined ? this.cb.getVersion(api, list) : undefined;
  }

  getStruct(api: DataAPIType, list: ListType, key: KeyType): DataStruct | undefined {
    if (this.cb.getStruct !== undefined) {
      return this.cb.getStruct(api, list, key);
    }

    const obj = this.get(api, list, key) as any | undefined;
    if (obj === undefined) return undefined;

    return (api as unknown as DataAPI<CTX>).getStruct(obj.constructor);
  }
}

interface ToolDefResult {
  uiname: string;
  icon: number;
  toolpath: string;
  description: string | undefined;
  is_modal: boolean;
  inputs: Record<string, ToolPropertyBase>;
  outputs: Record<string, ToolPropertyBase>;
}

export class ToolOpIface {
  constructor() {}

  static tooldef(): ToolDefResult {
    return {
      uiname     : "!untitled tool",
      icon       : -1,
      toolpath   : "logical_module.tool", //logical_module need not match up to real module name
      description: undefined,
      is_modal   : false,
      inputs     : {}, //tool properties
      outputs    : {}, //tool properties
    };
  }
}

interface DataAPIClassLike {
  registerTool(cls: Function): void;
}

let DataAPIClass: DataAPIClassLike | undefined = undefined;

export function setImplementationClass(cls: DataAPIClassLike): void {
  DataAPIClass = cls;
}

export function registerTool(cls: Function): void {
  if (DataAPIClass === undefined) {
    throw new Error("data api not initialized properly; call setImplementationClass");
  }

  return DataAPIClass.registerTool(cls);
}
