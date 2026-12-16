/**

 This is the main datapath controller module, inspired by Blender's RNA system.

 Datapaths are special bindings for objects; they store types (e.g. float, int, enumeration, string),
 as well as lots of UI-specific metadata (like human-readable names, tooltips, icons, numeric ranges, etc).

 Controller bindings are intended to present a more unified and coherent model of the
 application model than may actually exists.  This is inspired by Blender's RNA system, which
 hides almost all of Blender's core data structure complexity (Blender is written in C) from
 users who e.g. write python scripts, extend the UI, use advanced animation features, or anything else
 that uses RNA paths.

 ## Contexts

 The datapath system works in tandem with the context module.  Contexts are client-provided classes
 that the datapath API and ToolOps use to communicate with the application state.

 ## Example

 <pre>

 function initMyDataAPI() {
 let api = new DataAPI();

 //map MyContextClass to a struct, true tells mapStruct to auto-create
 //the struct if it doesn't already exist.
 let st = api.mapStruct(MyContextClass, true);
 api.setRoot(st);

 //set fields of struct, e.g. st.int, st.float, st.enum, st.struct, etc

 //build toolsys api. Passing the root struct and its class adds the bindings for
 //default tool operator settings, and a ".toolDefaults" getter reaching api.registry
 buildToolSysAPI(api, true, st, MyContextClass);

 return api;
 }
 </pre>
 */
import * as toolprop from "../toolsys/toolprop";
import { parsePathOverrides } from "./path_overrides";
import * as parseutil from "../util/parseutil";
import { print_stack } from "../util/util";
import { ToolOp, ToolDef } from "../toolsys/toolop";
import { PropTypes, PropFlags } from "../toolsys/toolprop";
import * as util from "../util/util";
import { DataPathSetOp } from "./controller_ops";
import { Curve1DProperty } from "../curve/curve1d_toolprop";
import type { KeyMap } from "../util/simple_events";
import type { Vector2Like, Vector3Like, Vector4Like } from "../util/vectormath";
import { isVecProperty, ToolPropertyTypes } from "../toolsys";
import type { Curve1D } from "../curve/curve1d";

import {
  DataPath,
  DataFlags,
  DataTypes,
  DataPathError,
  getTempProp,
  ListIFace,
  ListFuncs,
  DataList,
  DataPathToolProperty,
  suggestPropertyKeys,
} from "./controller_base";
import {
  DataPathWatcher,
  DataPathWatcherOpts,
  PathWatchCallback,
  notifyPathChange,
} from "./pathwatch";
import { ModelMounts } from "./path_model";
import type { MountedPath, PathModel } from "./path_model";
import { propertyStructOf } from "./property_structs";
import type { EnclosingProperty } from "./controller_abstract";

declare global {
  interface SymbolConstructor {
    ToolID: symbol;
  }
}

export * from "./controller_base";
export * from "./pathwatch";
const PUTLParseError = parseutil.PUTLParseError;

import type { TokFunc } from "../util/parseutil";

const tk = <T = string>(name: string, re: RegExp, func?: TokFunc<T>) =>
  new parseutil.tokdef<T>(name, re, func);
const tokens = [
  tk("ID", /[a-zA-Z_$]+[a-zA-Z_$0-9]*/),
  tk<number>("NUM", /-?[0-9]+/, (t) => {
    t.value = parseInt(t.value as unknown as string);
    return t;
  }),
  tk<number>("NUMBER", /-?[0-9]+\.[0-9]*/, (t) => {
    t.value = parseFloat(t.value as unknown as string);
    return t;
  }),
  tk("STRLIT", /'.*?'/, (t) => {
    t.value = t.value.slice(1, t.value.length - 1);
    return t;
  }),
  tk("STRLIT", /".*?"/, (t) => {
    t.value = t.value.slice(1, t.value.length - 1);
    return t;
  }),
  tk("DOT", /\./),
  tk("EQUALS", /(=)|(==)/),
  tk("LSBRACKET", /\[/),
  tk("RSBRACKET", /\]/),
  tk("AND", /&/),
  tk("WS", /[ \t\n\r]+/, () => undefined), //drop token
];

const lexer = new parseutil.lexer(tokens, (t) => {
  console.warn("Parse error", t);
  throw new DataPathError();
});

export const pathParser = new parseutil.parser(lexer);

const parserStack = new Array<parseutil.parser>(32);
for (let i = 0; i < parserStack.length; i++) {
  parserStack[i] = pathParser.copy();
}
let parserStackCur = 0;

import { setImplementationClass } from "./controller_base";
import { initToolPaths } from "../toolsys/toolpath";
import { defaultsFor } from "../toolsys/toolregistry";
import { ToolPropertyCache } from "../toolsys/tooldefaults";
import type { IToolOpConstructor } from "../toolsys/toolop";
import { ContextLike, ModelInterface, ResolvePathResult } from "./controller_abstract";

export { DataPathError, DataFlags } from "./controller_base";

import { ToolProperty, IntProperty } from "../toolsys/toolprop";

Symbol.ToolID = Symbol("toolid");

const reportstack = ["api"];

export function pushReportName(name: string): void {
  if (reportstack.length > 1024) {
    console.trace("eerk, reportstack overflowed");
    reportstack.length = 0;
    reportstack.push("api");
  }

  reportstack.push(name);
}

function report(msg: string): void {
  const name = reportstack.length === 0 ? "api" : reportstack[reportstack.length - 1];

  util.console.context(name).warn(msg);
}

export function popReportName() {
  reportstack.pop();
}

export type DataStructAny<CTX extends ContextLike = ContextLike> = DataStruct<CTX, any>;

export class DataStruct<CTX extends ContextLike = ContextLike, STRUCT = unknown> {
  members: DataPath[];
  name: string;
  pathmap: Record<string, DataPath>;
  flag: number;
  dpath: DataPath | undefined;
  inheritFlag: number;

  constructor(members: DataPath[] | undefined = [], name = "unnamed") {
    this.members = [];
    this.name = name;
    this.pathmap = {};
    this.flag = 0;
    this.dpath = undefined; //owning DataPath

    this.inheritFlag = 0;

    for (const m of members ?? []) {
      this.add(m);
    }
  }

  clear(): this {
    this.pathmap = {};
    this.members = [];

    return this;
  }

  copy(): DataStruct {
    const ret = new DataStruct();

    ret.name = this.name;
    ret.flag = this.flag;
    ret.inheritFlag = this.inheritFlag;

    for (const m of this.members) {
      const m2 = m.copy();

      //don't copy struct or list references, just
      //direct properties

      if (m2.type === DataTypes.PROP) {
        m2.data = (m2.data as ToolProperty).copy() as unknown as typeof m2.data;
      }

      ret.add(m2);
    }

    return ret;
  }

  /**
   * Like .struct, but the type of struct is looked up
   * for objects at runtime.  Note that to work correctly each object
   * must create its own struct definition via api.mapStruct
   *
   * @param path
   * @param apiname
   * @param uiname
   * @param default_struct : default struct if one can't be looked up
   * @returns {*}
   */
  dynamicStruct<DS extends DataStruct = DataStruct>(
    path: string,
    apiname: string,
    uiname: string,
    default_struct?: DS,
    validStructs?: DataStruct[] // empty for unlimited
  ): DataStruct {
    const ret = default_struct ? default_struct : (new DataStruct() as DS);

    const dpath = new DataPath(
      path,
      apiname,
      ret as unknown as ToolProperty,
      DataTypes.DYNAMIC_STRUCT
    );
    dpath.validStructs = validStructs ?? [];
    ret.inheritFlag |= this.inheritFlag;

    ret.dpath = dpath;

    this.add(dpath);
    return ret;
  }

  struct<DS extends DataStruct = DataStruct<CTX, unknown>>(
    path: string,
    apiname: string,
    uiname: string,
    existing_struct?: DS
  ): DS {
    const ret = existing_struct ? existing_struct : (new DataStruct() as DS);

    const dpath = new DataPath(path, apiname, ret as unknown as ToolProperty, DataTypes.STRUCT);
    ret.inheritFlag |= this.inheritFlag;
    ret.dpath = dpath;

    this.add(dpath);
    return ret;
  }

  customGet(getter: (this: ToolProperty) => unknown): this {
    this.dpath!.customGet(getter);

    return this;
  }

  customGetSet(
    getter: (this: ToolProperty) => unknown,
    setter: (this: ToolProperty, val: unknown) => void
  ): this {
    this.dpath!.customGetSet(getter, setter);

    return this;
  }

  color3(path: string, apiname: string, uiname: string, description: string = uiname) {
    const ret = this.vec3(path, apiname, uiname, description);

    (ret.data as ToolProperty).subtype = toolprop.PropSubTypes.COLOR;
    ret.range(0, 1);
    ret.simpleSlider();

    ret.noUnits();

    return ret;
  }

  color4(path: string, apiname: string, uiname: string, description = uiname) {
    const ret = this.vec4(path, apiname, uiname, description);

    (ret.data as ToolProperty).subtype = toolprop.PropSubTypes.COLOR;
    ret.range(0, 1);
    ret.simpleSlider();

    ret.noUnits();

    return ret;
  }

  arrayList<T extends number = number>(
    path: string,
    apiname: string,
    structdef: DataStruct,
    uiname: string,
    description: string
  ): DataPath {
    const ret = this.list<number[], number, number>(path, apiname, {
      getIter(api: DataAPI, list: T[]) {
        return list[Symbol.iterator]();
      },
      getLength(api: DataAPI, list: T[]) {
        return list.length;
      },
      get(api: DataAPI, list: T[], key: number) {
        return list[key];
      },
      set(api: DataAPI, list: T[], key: number, val: T) {
        if (typeof key === "string") {
          key = parseInt(key);
        }

        if (key < 0 || key >= list.length) {
          throw new DataPathError("Invalid index " + key);
        }

        list[key] = val;
      },
      getKey(api: DataAPI, list: T[], value: T) {
        return list.indexOf(value);
      },
      getStruct(api: DataAPI, list: T[], key: string | number) {
        return structdef;
      },
    });

    return ret;
  }

  color3List(path: string, apiname: string, uiname: string, description: string): DataPath {
    return this.vectorList(3, path, apiname, uiname, description, toolprop.PropSubTypes.COLOR);
  }

  color4List(path: string, apiname: string, uiname: string, description: string): DataPath {
    return this.vectorList(4, path, apiname, uiname, description, toolprop.PropSubTypes.COLOR);
  }

  vectorList(
    size: number,
    path: string,
    apiname: string,
    uiname: string,
    description: string,
    subtype: number
  ): DataPath {
    let type;

    switch (size) {
      case 2:
        type = toolprop.Vec2Property;
        break;
      case 3:
      case 4:
        type = toolprop.Vec4Property;
    }

    if (type === undefined) {
      throw new DataPathError("Invalid size for vectorList; expected 2 3 or 4");
    }

    const pstruct = new DataStruct(undefined, "Vector");
    pstruct.vec3("", "co", "Coords", "Coordinates");

    type VecList = number[][];
    type Vec = number[];
    const ret = this.list<VecList, number, Vec>(path, apiname, {
      getIter(api: DataAPI, list: VecList) {
        return list[Symbol.iterator]();
      },
      getLength(api: DataAPI, list: VecList) {
        return list.length;
      },
      get(api: DataAPI, list: VecList, key: number) {
        return list[key];
      },
      set(api: DataAPI, list: VecList, key: number, val: Vec) {
        if (typeof key == "string") {
          key = parseInt(key);
        }

        if (key < 0 || key >= list.length) {
          throw new DataPathError("Invalid index " + key);
        }

        list[key] = val;
      },
      getKey(api: DataAPI, list: VecList, value: Vec) {
        return list.indexOf(value);
      },
      getStruct(api: DataAPI, list: VecList, key: number) {
        return pstruct;
      },
    });

    return ret;
  }

  bool(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.BoolProperty(undefined, apiname, uiname, description);

    const dpath = new DataPath<CTX, boolean, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  vec2(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.Vec2Property(undefined, apiname, uiname, description);

    const dpath = new DataPath<CTX, Vector2Like, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  vec3(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.Vec3Property(undefined, apiname, uiname, description);
    //prop.uiname = uiname;

    const dpath = new DataPath<CTX, Vector3Like, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  vec4(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.Vec4Property(undefined, apiname, uiname, description);
    //prop.uiname = uiname;

    const dpath = new DataPath<CTX, Vector4Like, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  float(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.FloatProperty(0, apiname, uiname, description);

    const dpath = new DataPath<CTX, number, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  textblock(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.StringProperty(undefined, apiname, uiname, description);
    prop.multiLine = true;

    const dpath = new DataPath<CTX, string, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  report(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.ReportProperty(undefined, apiname, uiname, description);

    const dpath = new DataPath<CTX, string, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  string(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.StringProperty(undefined, apiname, uiname, description);

    const dpath = new DataPath<CTX, string, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  int(path: string, apiname: string, uiname?: string, description?: string, prop?: IntProperty) {
    if (!prop) {
      prop = new toolprop.IntProperty(0, apiname, uiname, description);
    }

    const dpath = new DataPath<CTX, number, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  curve1d(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new Curve1DProperty(undefined);

    prop.apiname = apiname;
    prop.uiname = uiname;
    prop.description = description;

    const dpath = new DataPath<CTX, Curve1D, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  enum(path: string, apiname: string, enumdef: any, uiname?: string, description?: string) {
    let prop;

    if (enumdef instanceof toolprop.EnumProperty) {
      prop = enumdef;
    } else {
      prop = new toolprop.EnumProperty(undefined, enumdef, apiname, uiname, description);
    }

    const dpath = new DataPath<CTX, number, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  list<ListType = any, KeyType = any, ObjType = any>(
    path: string,
    apiname: string,
    funcs:
      | ListIFace<DataAPI, ListType, KeyType, ObjType>
      | ListFuncs<DataAPI, ListType, KeyType, ObjType, CTX>
  ) {
    const array = new DataList<DataAPI, ListType, KeyType, ObjType, CTX>(funcs);
    const dpath = new DataPath<CTX, ListType, STRUCT>(path, apiname, array);
    dpath.type = DataTypes.ARRAY;

    this.add(dpath);
    return dpath;
  }

  flags(path: string, apiname: string, enumdef: any, uiname?: string, description?: string) {
    let prop;

    if (enumdef === undefined || !(enumdef instanceof toolprop.ToolProperty)) {
      prop = new toolprop.FlagProperty(undefined, enumdef, apiname, uiname, description);
    } else {
      prop = enumdef;
    }

    const dpath = new DataPath<CTX, number, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  remove(m: string | DataPath) {
    if (typeof m === "string") {
      m = this.pathmap[m];
    }

    if (!(m.apiname in this.pathmap)) {
      throw new Error("Member not in struct " + m.apiname);
    }

    delete this.pathmap[m.apiname];
    this.members.remove(m);
  }

  fromToolProp<P extends ToolProperty, T = P["type"]>(
    path: string,
    prop: P,
    apiname = prop.apiname?.length ? prop.apiname : path
  ) {
    const dpath = new DataPath<CTX, T, STRUCT>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  add(dpath: DataPath) {
    if (dpath.apiname in this.pathmap) {
      if (window.DEBUG?.datapaths) {
        console.warn(
          "Overriding existing member '" + dpath.apiname + "' in datapath struct",
          this.name
        );
      }

      this.remove(this.pathmap[dpath.apiname]);
    }

    dpath.flag |= this.inheritFlag;

    this.members.push(dpath);
    dpath.parent = this;

    this.pathmap[dpath.apiname] = dpath;

    return this;
  }
}

const _dummypath = new DataPath();

const DummyIntProperty = new IntProperty();
const CLS_API_KEY_CUSTOM = Symbol("dp_map_custom");

/** What `mapStructCustom` takes: the struct to read one instance through. */
export type CustomStructCB = (
  instance: any,
  api: DataAPI<any>
) => DataStruct<any> | undefined | void;

/**
 * Resolve the most stable name available for `cls`, in priority order:
 *
 *   1. an explicit name passed to `mapStruct`/`mapStructCustom`/`inheritStruct`;
 *   2. the nstructjs registered name (`cls.structName`) — a string literal that
 *      bundlers can't mangle, the same name used for serialization;
 *   3. `cls.name` — the JS constructor name, which production bundlers mangle, so
 *      it's only a last resort for classes nobody looks up by name.
 */
function resolveStructName(cls: any, explicit?: string): string {
  if (explicit !== undefined) {
    return explicit;
  }

  if (
    Object.prototype.hasOwnProperty.call(cls, "structName") &&
    typeof cls.structName === "string"
  ) {
    return cls.structName;
  }

  return cls.name;
}

export type BoundConstructor = abstract new (...args: any[]) => any;

/**
 * Augmentable seam mapping a wrapped model *type* to the datapaths that may be
 * used to signal updates on it. Empty in the standalone library (so it builds
 * without an app); the app's generated catalog fills it via declaration merging
 * — mirrors {@link DataPathRegistry} and the theme `ThemeKeyRegistry` seam.
 *
 * Each entry, keyed by an internal struct name (never seen at call sites):
 *   - `self`:    the model instance type — the join key, matched *structurally*
 *                so `updateFrom<Vertex>()` finds this entry regardless of the key
 *   - `members`: union of that struct's DataStruct member apinames
 *   - `paths`:   union of root datapaths whose endpoint resolves to this type
 *
 * Regenerate with `pnpm run gen:paths` (emits generated/struct-catalog.ts).
 */
export interface StructCatalog {}

type _StructSelf<E> = E extends { self: infer S } ? S : never;

/**
 * Find the {@link StructCatalog} entry whose `self` type is *mutually
 * assignable* with `T` (a nominal-ish match, so structurally-identical structs
 * are the one caveat — brand them to disambiguate).
 */
export type StructEntryFor<T> = {
  [K in keyof StructCatalog]: [T] extends [_StructSelf<StructCatalog[K]>]
    ? [_StructSelf<StructCatalog[K]>] extends [T]
      ? StructCatalog[K]
      : never
    : never;
}[keyof StructCatalog];

/** Datapaths that resolve to an instance of `T` (empty seam ⇒ `never`). */
export type StructUpdatePath<T> = StructEntryFor<T> extends { paths: infer P } ? P : never;
/** Member apinames of `T`'s DataStruct (empty seam ⇒ `never`). */
export type StructUpdateMember<T> = StructEntryFor<T> extends { members: infer M } ? M : never;

/**
 * One api's view of every registry it lists, and the object `ctx.toolDefaults` answers
 * with. The tree under `accessors` is the api's; each tool's leaf is the owning registry's
 * own value record, so a write through the datapath lands in that registry's storage.
 *
 * Not exported: the `pathux` barrel re-exports this module wholesale, and a name here
 * becomes public API. `ToolDefaults` below is the type alias consumers name it by.
 */
class ToolDefaultsView {
  /** Prefix tree. Only grows, so a struct already bound to a node stays valid. */
  readonly accessors: Record<string, any> = {};

  constructor(readonly api: DataAPI<any>) {}

  /* The four questions ToolPropertyCache answers, routed to the registry that owns the
     class rather than to whichever one happens to be listed first. */

  useDefault(cls: IToolOpConstructor, key: string, prop: ToolProperty): boolean {
    return defaultsFor(cls).useDefault(cls, key, prop);
  }

  has(cls: IToolOpConstructor, key: string, prop: ToolProperty): boolean {
    return defaultsFor(cls).has(cls, key, prop);
  }

  get<T>(cls: IToolOpConstructor, key: string, prop: ToolProperty<T>): T | undefined {
    return defaultsFor(cls).get(cls, key, prop);
  }

  set<T>(cls: IToolOpConstructor, key: string, prop: ToolProperty<T>): void {
    defaultsFor(cls).set(cls, key, prop);
  }
}

/** What `ctx.toolDefaults` and `DataAPI.toolDefaults` answer with. */
export type ToolDefaults = ToolDefaultsView;

export class DataAPI<CTX extends ContextLike = ContextLike> extends ModelInterface {
  private _rootContextStruct: DataStruct | undefined;

  private _toolDefaults: ToolDefaultsView | undefined;

  /** Every struct this api has mapped, in creation order. */
  structs: DataStruct[] = [];

  /** This api's structs, keyed on the class. Weak, so a dead class takes its struct. */
  private readonly _structsByClass = new WeakMap<object, DataStruct>();

  /**
   * Reverse index into the same structs, by the stable (mangle-proof) name
   * `resolveStructName` derived. See `getStructByName`.
   */
  private readonly _structsByName: Record<string, DataStruct> = {};
  /** Message from the most recent failed resolvePath (incl. "did you mean" hints). */
  lastResolveError: string | undefined = undefined;

  private readonly _mounts = new ModelMounts<CTX>();
  /** What a mounted path's resolve result names as its struct. */
  private readonly _mountedStruct = new DataStruct(undefined, "MountedModel");

  constructor() {
    super();

    this.structs = [];
  }

  /** The struct paths start at. Setting one that has a mounted model's prefix as a member throws. */
  get rootContextStruct(): DataStruct | undefined {
    return this._rootContextStruct;
  }

  set rootContextStruct(sdef: DataStruct | undefined) {
    this._mounts.checkRoot(sdef);
    this._rootContextStruct = sdef;
  }

  /**
   * Sends the paths `prefix` and `prefix.…` to `model`. Throws when the prefix is taken. A member
   * added to the root struct later under that name is hidden by the model. Returns the function
   * that takes the model out again.
   */
  mountModel(prefix: string, model: PathModel<CTX>): () => void {
    return this._mounts.mount(prefix, model, this.rootContextStruct);
  }

  /** The mounted model that answers `path`, and the path as that model knows it. */
  modelOf(path: string): MountedPath<CTX> | undefined {
    return this._mounts.find(path);
  }

  getValue<T = unknown>(ctx: CTX, path: string, rootStruct?: T): T | undefined {
    if (typeof ctx === "string") {
      throw new Error("You forgot to pass context to getValue");
    }
    const mounted = rootStruct === undefined ? this.modelOf(path) : undefined;
    if (mounted === undefined) {
      return super.getValue(ctx, path, rootStruct);
    }
    return this._mounts.getValue(ctx, mounted) as T | undefined;
  }

  /** `run` names the user action the write belongs to. Only a mounted model hears it. */
  setValue<T = unknown>(ctx: CTX, path: string, val: T, rootStruct?: unknown, run?: string): void {
    const mounted = rootStruct === undefined ? this.modelOf(path) : undefined;
    if (mounted === undefined) {
      super.setValue(ctx, path, val, rootStruct);
    } else if (this._mounts.setValue(ctx, mounted, val, run)) {
      notifyPathChange(path);
    }
  }

  /**
   * The struct a path continues into past a property of `propType` (see
   * `registerPropertyStruct`), built on this api the first time it is asked for.
   */
  propertyStruct(propType: number): DataStruct | undefined {
    return propertyStructOf(this as unknown as DataAPI, propType);
  }

  static toolRegistered(cls: any) {
    return ToolOp.isRegistered(cls);
    //let key = toolkey(cls);
    //return key in tool_classes;
  }

  static registerTool(cls: any) {
    console.warn("Outdated function simple_controller.DataAPI.registerTool called");

    return ToolOp.register(cls);

    //let key = toolkey(cls);
    //
    //if (!(key in tool_classes)) {
    //  tool_classes[key] = cls;
    //}
  }

  getStructsForList(dpath: DataPath): DataStruct[] {
    return dpath.validStructs;
  }

  getStructsForStruct(dpath: DataPath): DataStruct[] {
    return this.getStructsForList(dpath);
  }

  setRoot(sdef: DataStruct) {
    this.rootContextStruct = sdef;
  }

  /**
   * The saved tool defaults of every registry this api lists, as one tree. A prefix two
   * registries both use is one node here, with each tool's values still read out of its
   * own registry.
   */
  get toolDefaults(): ToolDefaults {
    if (this._toolDefaults === undefined) {
      this._toolDefaults = new ToolDefaultsView(this);
    }

    if (this._toolDefaultsDirty) {
      this._toolDefaultsDirty = false;
      this._buildToolDefaults();
    }

    return this._toolDefaults;
  }

  /** The struct `toolDefaults.<prefix>.<tool>.<prop>` resolves through. */
  toolDefaultsStruct(): DataStruct {
    return this.mapStruct(this.toolDefaults as never, true, "ToolDefaults");
  }

  /**
   * Walks the merged toolpath table into the tree and its structs. The root is wiped
   * first, the way one registry's own struct used to be; prefix nodes are kept, since a
   * struct bound to a node cannot be rebound once something holds it.
   */
  private _buildToolDefaults(): void {
    const view = this._toolDefaults!;
    const root = this.mapStruct(view as never, true, "ToolDefaults");

    root.clear();

    for (const [toolpath, entry] of this.toolPaths) {
      const def = entry.cls._getFinalToolDef();
      const segments = toolpath
        .trim()
        .split(".")
        .filter((f) => f.trim().length > 0);

      if (segments.length === 0) {
        continue;
      }

      let obj: Record<string, any> = view.accessors;
      let st = root;

      for (let i = 0; i < segments.length; i++) {
        const k = segments[i];
        const last = i === segments.length - 1;

        if (!(k in obj)) {
          // The leaf is the registry's own record, so a write lands in its storage
          obj[k] = last ? entry.registry.defaults.valuesFor(toolpath.trim()) : {};
        }

        const st2 = this.mapStruct(obj[k], true, k);

        // The dataref is the view, so the first hop has to name the tree it hangs from
        if (!(st.pathmap && k in st.pathmap)) {
          st.struct(i === 0 ? "accessors." + k : k, k, k, st2);
        }

        obj = obj[k];
        st = st2;
      }

      for (const key in def.inputs) {
        const prop = def.inputs[key];

        if (prop.flag & (PropFlags.PRIVATE | PropFlags.READ_ONLY)) {
          continue;
        }

        const name = ToolPropertyCache._accessorName(key, prop);

        if (st.pathmap && name in st.pathmap) {
          continue;
        }

        const prop2 = prop.copy();
        let uiname = prop.uiname;

        if (!uiname || uiname.trim().length === 0) {
          uiname = prop.apiname;
        }
        if (!uiname || uiname.trim().length === 0) {
          uiname = key;
        }

        prop2.uiname = ToolProperty.makeUIName(uiname);
        prop2.description = prop2.description || prop2.uiname;

        st.add(new DataPath(name, name, prop2));
      }
    }
  }

  /** Whether `mapStruct(cls, false)` would answer here. */
  hasStruct(cls: any) {
    return this._structsByClass.has(cls);
  }

  getStruct(cls: any) {
    return this.mapStruct(cls, false);
  }

  /**
   * Signal that `prop` changed on the model reached by `path`. Strongly typed:
   * pass the model type as the type argument, and `path` is restricted to the
   * datapaths that resolve to that type while `prop` is restricted to that
   * struct's members — both checked at compile time against the generated
   * {@link StructCatalog}.
   *
   * ```ts
   * api.updateFrom<BrushSettings>("workspace.brush", "size"); // ok
   * api.updateFrom<BrushSettings>("workspace.brush", "nope"); // ✗ not a member
   * api.updateFrom<BrushSettings>("canvas", "size");          // ✗ not a BrushSettings path
   * ```
   *
   * (With the empty standalone seam both params are `never`, so this is only
   * callable once the app's generated catalog is included — same opt-in model as
   * the typed `getDefault`/`prop` paths.)
   */
  updateFrom<T>(path: StructUpdatePath<T>, prop: StructUpdateMember<T>): void {
    this.notifyChange(`${path as unknown as string}.${prop as unknown as string}`);
  }

  /**
   * Coarser sibling of {@link updateFrom}: some instance of `T` had `prop`
   * change, without a known root path (e.g. raw model mutation that holds an
   * instance but not its path). Wakes every subscription whose endpoint resolves
   * to `(T, prop)`.
   */
  updateChanged<T>(prop: StructUpdateMember<T>): void {
    this.notifyChange(undefined, prop as unknown as string);
  }

  /**
   * Low-level change signal: marks matching subscriptions dirty and coalesces
   * their callbacks onto the next animation frame (see {@link notifyPathChange}).
   *
   *  - `notifyChange(path)` wakes watchers on `path` and its subtree/ancestors;
   *  - `notifyChange(undefined, prop)` is the type-scoped wake used by
   *    {@link updateChanged};
   *  - `notifyChange()` bumps the structural epoch and wakes every watcher —
   *    use it for tree-shape changes (active-object switch, list
   *    insert/remove, context swap) that invalidate resolved paths.
   */
  notifyChange(path?: string, prop?: string): void {
    if (typeof window !== "undefined" && window.DEBUG?.datapaths) {
      console.log("[datapath] notifyChange", { path, prop });
    }

    notifyPathChange(path, prop);
  }

  /**
   * Subscribe to changes on `path`: creates a {@link DataPathWatcher} that
   * owns change detection (read + snapshot + prop-aware compare) and invokes
   * `cb` when the value changes — pushed via {@link notifyChange} (rAF
   * coalesced) or polled via `watcher.tick()`.
   *
   * `ctx` may be a getter so long-lived watchers always see the current
   * context. The caller must hold the returned watcher and call
   * `watcher.remove()` (or {@link unsubscribe}) when done; the registry only
   * holds a weak ref.
   */
  watch(
    ctx: CTX | (() => CTX | undefined),
    path: string,
    cb: PathWatchCallback,
    opts?: DataPathWatcherOpts
  ): DataPathWatcher<CTX> {
    return new DataPathWatcher<CTX>(this, ctx, path, cb, opts).subscribe();
  }

  /** Register an unsubscribed {@link DataPathWatcher} (see {@link watch}). */
  subscribe(watcher: DataPathWatcher<CTX>): DataPathWatcher<CTX> {
    return watcher.subscribe();
  }

  /** Unsubscribe a watcher created with {@link watch}; alias of `watcher.remove()`. */
  unsubscribe(watcher: DataPathWatcher<CTX>): void {
    watcher.remove();
  }

  /**
   * Look up a struct definition by its stable name (see `resolveStructName`):
   * an explicit name passed to `mapStruct`, else the nstructjs registered name
   * (`cls.structName`), else `cls.name`. Unlike `getStruct(cls)` this does not
   * need a class reference, so it survives bundler name-mangling as long as the
   * struct was registered with an nstructjs/explicit name.
   */
  getStructByName(name: string): DataStruct | undefined {
    return this._structsByName[name];
  }

  mergeStructs(dest: DataStruct<CTX>, src: DataStruct<CTX>) {
    for (const m of src.members) {
      dest.add(m.copy());
    }
  }

  inheritStruct(cls: any, parent: any, auto_create_parent = false, name?: string) {
    let st = this.mapStruct(parent, auto_create_parent);

    if (st === undefined) {
      throw new Error("parent has no struct definition");
    }

    st = st.copy();

    this._addClass(cls, st, name);
    return st;
  }

  /**
   * Look up struct definition for a class.
   *
   * @param cls: the class
   * @param auto_create: If true, automatically create definition if not already existing.
   * @returns {IterableIterator<*>}
   */

  _addClass(cls: any, dstruct: DataStruct, name?: string) {
    const stableName = resolveStructName(cls, name);
    dstruct.name = stableName;

    this.structs.push(dstruct);
    this._structsByClass.set(cls, dstruct);
    const existing = this._structsByName[stableName];
    if (existing !== undefined && existing !== dstruct) {
      console.warn(
        `mapStruct: duplicate struct name "${stableName}"; keeping the first registration. ` +
          `Pass an explicit name to mapStruct/inheritStruct to disambiguate.`
      );
    } else {
      this._structsByName[stableName] = dstruct;
    }
  }

  /**
   * Associates `cls` with a struct chosen per instance rather than per class. The callback
   * is handed the instance and the api resolving it, and answers the struct to read it
   * through; `undefined` falls back to the dynamic path's own default struct.
   *
   * The callback lives on the class, so two apis share one — which is why the api is
   * passed in rather than closed over.
   */
  mapStructCustom<
    CLS extends BoundConstructor & {
      [CLS_API_KEY_CUSTOM]?: CustomStructCB;
    },
  >(cls: CLS, callback: CustomStructCB, name?: string) {
    this.mapStruct<CLS>(cls, true, name);
    cls[CLS_API_KEY_CUSTOM] = callback;
  }

  mapStruct<CLS extends BoundConstructor>(cls: CLS, auto_create = true, name?: string) {
    const mapped = this._structsByClass.get(cls);

    if (mapped !== undefined) {
      return mapped as DataStruct<CTX, InstanceType<CLS>>;
    }

    if (!auto_create) {
      // DataPathError, so resolvePath records it on lastResolveError instead of printing a
      // stack; the path still resolves to undefined either way
      throw new DataPathError(
        "class does not have a struct definition: " + resolveStructName(cls, name)
      );
    }

    let dstruct: DataStruct<CTX, InstanceType<CLS>>;

    if (name !== undefined && this._structsByName[name] !== undefined) {
      dstruct = this._structsByName[name];
    } else {
      dstruct = new DataStruct<CTX, InstanceType<CLS>>(undefined, resolveStructName(cls, name));
    }

    this._addClass(cls, dstruct, name);
    return dstruct;
  }

  //used for tagging error messages
  pushReportContext(name: string) {
    pushReportName(name);
  }

  //used for tagging error messages
  popReportContext() {
    popReportName();
  }

  /*
  massSetProp operate on lists.  The idea is to
  write a filter str inside a data path, e.g.

  ctx.api.massSetProp(ctx, "obj.list[{$.select}].value", 1);


  * */
  massSetProp<T = unknown>(ctx: CTX, massSetPath: string, value: T) {
    for (const path of this.resolveMassSetPaths(ctx, massSetPath)) {
      this.setValue(ctx, path, value);
    }
  }

  /**
   *
   * Mass set paths take the form list[{$.prop}]`, where the filter is inside of the list.
   * Note: `$.prop` cannot be an expression unless you enable eval with `struct.list().evalMassSetFilter()`.
   * An example of a more complicated expression might be:
   * `canvas.paths[{$.id % 2 === 0}].material.color`
   */
  resolveMassSetPaths(ctx: CTX, massSetPath: string): string[] {
    if (massSetPath.startsWith("/")) {
      massSetPath = massSetPath.slice(1, massSetPath.length);
    }

    const start = massSetPath.search("{");
    const end = massSetPath.search("}");

    if (start < 0 || end < 0) {
      console.log(
        `
Mass set paths take the form \`list[{$.prop}]\`, where the filter is inside of the list.
Note: \`$.prop\` cannot be an expression unless you enable eval with \`struct.list().evalMassSetFilter()\`.
An example of a more complicated expression might be: 
\`canvas.paths[{$.id % 2 === 0}].material.color\``.trim()
      );
      throw new DataPathError("Invalid mass set datapath: " + massSetPath);
    }

    const prefix = massSetPath.slice(0, start - 1);
    const filter = massSetPath.slice(start + 1, end);
    const suffix = massSetPath.slice(end + 2, massSetPath.length);

    const rdef1 = this.resolvePath(ctx, prefix);
    if (rdef1 === undefined) {
      throw new DataPathError('unknown path: "' + prefix + '"');
    }

    // applyFilter isn't inferring rdef1 without the | undefined bleh
    // thus this hack
    const rdef = rdef1!;

    // TODO: see if we can use rdef.dpath instead
    if (!(rdef.prop instanceof DataList)) {
      throw new DataPathError(
        "massSetPath expected a path resolving to a DataList: " + massSetPath
      );
    }

    const paths = [];

    const list = rdef.prop;
    const api = ctx.api ?? this;

    function applyFilter(obj: any) {
      const forceEval = rdef.dpath.flag & DataFlags.USE_EVAL_MASS_SET_PATHS;

      if (obj === undefined) {
        return undefined;
      } else if (!forceEval && (typeof obj === "object" || typeof obj === "function")) {
        const st = api.mapStruct(obj.constructor, false);

        let path = filter;
        if (path.startsWith("$")) {
          path = path.slice(1, filter.length).trim();
        }
        if (path.startsWith(".")) {
          path = path.slice(1, filter.length).trim();
        }

        try {
          return api.getValue(obj, path, st);
        } catch (error) {
          if (!(error instanceof DataPathError)) {
            util.print_stack(error as Error);
            console.error("Error in datapath callback");
          }

          return false;
        }
      } else {
        const code = `
        (function filter($) {
          return ${filter};
        })
        `;
        //bundler friendly form
        const func = (0, eval)(code);
        return func(obj);
      }
    }

    for (const obj of list.getIter(this, rdef.value)) {
      if (!applyFilter(obj)) {
        continue;
      }

      const key = "" + list.getKey(this, rdef.value, obj);
      const path = `${prefix}[${key}]${suffix}`;

      /* validate the final path */
      try {
        this.getValue(ctx, path);
      } catch (error) {
        if (!(error instanceof DataPathError)) {
          util.print_stack(error as Error);
          console.error(path + ": Error in datapath API");
        }

        continue;
      }

      paths.push(path);
    }

    return paths;
  }

  resolvePath(
    ctx: CTX,
    inpath: string,
    ignoreExistence = false,
    dstruct?: DataStruct
  ): ResolvePathResult | undefined {
    const parser = parserStack[parserStackCur++];
    let ret;

    if (inpath[0] === "/") {
      inpath = inpath.slice(1, inpath.length).trim();
    }

    this.lastResolveError = undefined;
    const mounted = dstruct === undefined ? this.modelOf(inpath) : undefined;

    try {
      ret = mounted
        ? this._mounts.resolve(ctx, mounted, this._mountedStruct)
        : this.resolvePath_intern(ctx, inpath, ignoreExistence, parser, dstruct);
    } catch (error) {
      //throw new DataPathError("bad path " + path);
      if (error instanceof DataPathError) {
        this.lastResolveError = error.message;
      } else {
        util.print_stack(error as Error);
        report("error while evaluating path " + inpath);
      }

      if (window.DEBUG?.datapaths) {
        util.print_stack(error as Error);
      }

      ret = undefined;
    }

    parserStackCur--;

    if (ret?.prop && ret.dpath && ret.dpath.flag & DataFlags.USE_CUSTOM_PROP_GETTER) {
      ret.prop = this.getPropOverride(ctx, inpath, ret.dpath, ret.obj) as ToolPropertyTypes;
    }

    if (ret?.prop && ret.dpath?.ui_name_get) {
      const dummy = {
        datactx : ctx,
        datapath: inpath,
        dataref : ret.obj,
      };

      const name = ret.dpath.ui_name_get.call(dummy as unknown as ToolProperty);

      ret.prop.uiname = "" + name;
    }

    return ret;
  }

  getPropOverride<P extends ToolProperty | ToolPropertyTypes>(
    ctx: CTX,
    path: string,
    dpath: DataPath,
    obj: any,
    prop = dpath.data as ToolProperty
  ): P {
    using execCtx = prop.execWithContext();
    execCtx.ctx = ctx;
    execCtx.datapath = path;
    execCtx.dataref = obj;

    const newprop = getTempProp<P>(prop.type);
    prop.copyTo(newprop);
    dpath.propGetter!.call(prop, newprop);
    return newprop;
  }

  /**
   get meta information for a datapath.

   @param ignoreExistence: don't try to get actual data associated with path,
    just want meta information
   */
  resolvePath_intern(
    ctx: CTX,
    inpath: string,
    ignoreExistence = false,
    p = pathParser,
    dstruct?: DataStruct
  ): ResolvePathResult | undefined {
    inpath = inpath.replace("==", "=");

    p.input(inpath);

    dstruct = dstruct || this.rootContextStruct;

    let obj = ctx as any;
    let lastobj = ctx as any;
    let subkey: string | number | undefined;
    let lastobj2: any | undefined;
    let lastkey: string | number | undefined;
    let prop: ToolPropertyTypes | undefined;
    let lastdpath: DataPath | undefined;
    let enclosing: EnclosingProperty | undefined;

    function p_key() {
      const t = p.peeknext()!;
      if (t.type === "NUM" || t.type === "STRLIT") {
        p.next();
        return t.value as string | number;
      } else {
        throw new PUTLParseError("Expected list key");
      }
    }

    let _i = 0;
    while (!p.at_end()) {
      let key = p.expect("ID");
      let dpath = dstruct!.pathmap[key];

      lastdpath = dpath;

      if (dpath === undefined) {
        if (key === "length" && prop !== undefined && prop instanceof DataList) {
          prop.getLength(this, obj);

          prop = DummyIntProperty;

          (prop as any).name = "length";
          prop.flag = PropFlags.READ_ONLY;

          dpath = _dummypath;
          dpath.type = DataTypes.PROP;
          dpath.data = prop as unknown as DataPathToolProperty;
          dpath.struct = dpath.parent = dstruct;
          dpath.flag = DataFlags.READ_ONLY;
          dpath.path = "length";

          /*
          parent: lastobj2,
            obj: lastobj,
            value: obj,
            key: lastkey,
            //*/
        } else if (key === "active" && prop !== undefined && prop instanceof DataList) {
          const act = prop.getActive(this, obj);

          if (act === undefined && !ignoreExistence) {
            throw new DataPathError("no active elem ent for list");
          }

          const actkey =
            obj !== undefined && act !== undefined ? prop.getKey(this, obj, act) : undefined;

          dstruct = prop.getStruct(this, obj, actkey);
          if (dstruct === undefined) {
            throw new DataPathError(
              "couldn't get data type for " + inpath + "'s element '" + key + "'"
            );
          }

          _dummypath.parent = dpath;
          dpath = _dummypath;

          lastobj = obj;
          obj = act;

          dpath.type = DataTypes.STRUCT;
          dpath.data = dstruct;
          dpath.path = key;

          p.optional("DOT");

          continue;
        } else {
          throw new DataPathError(
            `${inpath}: unknown property "${key}"` +
              suggestPropertyKeys(key, Object.keys(dstruct!.pathmap))
          );
        }
      }

      let dynstructobj = undefined;

      if (dpath.type === DataTypes.STRUCT) {
        dstruct = dpath.data as DataStruct;
        // reset current prop
        prop = undefined;
      } else if (dpath.type === DataTypes.DYNAMIC_STRUCT) {
        let ok = false;
        // reset current prop
        prop = undefined;

        if (obj !== undefined) {
          let obj2;

          if (dpath.flag & DataFlags.USE_CUSTOM_GETSET) {
            const fakeprop = dpath.getSet!;
            fakeprop.ctx = ctx;
            fakeprop.dataref = obj;
            fakeprop.datapath = inpath;
            obj2 = (fakeprop as any).get();
            fakeprop.ctx = fakeprop.datapath = fakeprop.dataref = undefined;
          } else {
            obj2 = (obj as any)[dpath.path];
          }

          dynstructobj = obj2;

          if (obj2 !== undefined) {
            if (CLS_API_KEY_CUSTOM in obj2.constructor) {
              dstruct = obj2.constructor[CLS_API_KEY_CUSTOM](obj2, this) as DataStruct;
            } else {
              dstruct = this.mapStruct(obj2.constructor, false);
            }
          } else {
            dstruct = dpath.data as DataStruct;
          }

          if (dstruct === undefined) {
            dstruct = dpath.data as DataStruct;
          }

          ok = dstruct !== undefined;
        }

        if (!ok) {
          throw new DataPathError("dynamic struct error for path: " + inpath);
        }
      } else {
        prop = dpath.data as ToolPropertyTypes;
      }

      if (prop && dpath.flag & DataFlags.USE_CUSTOM_PROP_GETTER) {
        prop = this.getPropOverride(ctx, inpath, dpath, obj) as ToolPropertyTypes;
      }

      if (dpath.path.search(/\./) >= 0) {
        const keys = dpath.path.split(/\./);

        for (const key of keys) {
          lastobj2 = lastobj;
          lastobj = obj;
          lastkey = key;

          if (obj === undefined && !ignoreExistence) {
            throw new DataPathError("no data for " + inpath);
          } else if (obj !== undefined) {
            obj = (obj as any)[key.trim()];
          }
        }
      } else {
        lastobj2 = lastobj;
        lastobj = obj;

        lastkey = dpath.path;

        if (dpath.flag & DataFlags.USE_CUSTOM_GETSET) {
          const fakeprop = dpath.getSet!;

          if (!fakeprop && dpath.type === DataTypes.PROP) {
            const prop = dpath.data as any;

            using execCtx = prop.execWithContext(ctx);
            execCtx.ctx = ctx;
            execCtx.dataref = obj;
            execCtx.datapath = inpath;

            try {
              obj = prop.getValue();
            } catch (error) {
              util.print_stack(error as Error);
              obj = undefined;
            }

            if (typeof obj === "string" && prop.type & (PropTypes.ENUM | PropTypes.FLAG)) {
              obj = prop.values[obj];
            }
          } else {
            fakeprop.ctx = ctx;
            fakeprop.dataref = obj;
            fakeprop.datapath = inpath;

            obj = (fakeprop as any).get();
            fakeprop.ctx = fakeprop.datapath = fakeprop.dataref = undefined;
          }
        } else if (obj === undefined && !ignoreExistence) {
          throw new DataPathError("no data for " + inpath);
        } else if (dpath.type === DataTypes.DYNAMIC_STRUCT) {
          obj = dynstructobj;
        } else if (obj !== undefined && dpath.path !== "") {
          obj = obj[dpath.path];
        }
      }

      const t = p.peeknext();
      if (t === undefined) {
        break;
      }

      if (t.type === "DOT") {
        p.next();

        // the path walks into a property whose value has a struct of its own (a curve); with no
        // value there it resolves no further, as before
        const sub =
          prop !== undefined && dpath.type === DataTypes.PROP && obj !== undefined && obj !== null
            ? this.propertyStruct((prop as ToolProperty).type)
            : undefined;
        if (sub !== undefined) {
          enclosing = {
            dpath,
            prop : prop as ToolProperty,
            owner: lastobj,
            value: obj,
            path : inpath.slice(0, t.lexpos).trim(),
          };
          dstruct = sub;
          prop = undefined;
        }
      } else if (
        t.type === "EQUALS" &&
        prop !== undefined &&
        (prop as ToolProperty).type & (PropTypes.ENUM | PropTypes.FLAG)
      ) {
        p.expect("EQUALS");

        const t2 = p.peeknext();
        const type = t2?.type === "ID" ? "ID" : "NUM";

        let val = p.expect(type) as string | number;

        const val1 = val;

        if (typeof val == "string") {
          val = (prop as toolprop.EnumProperty).values[val];
        }

        if (val === undefined) {
          throw new DataPathError("unknown value " + val1);
        }

        if (val in (prop as toolprop.EnumProperty).keys) {
          subkey = (prop as toolprop.EnumProperty).keys[val];
        }

        key = dpath.path;
        obj = !!(lastobj[key] == val);
      } else if (
        t.type === "AND" &&
        prop !== undefined &&
        (prop as ToolProperty).type & (PropTypes.ENUM | PropTypes.FLAG)
      ) {
        p.expect("AND");

        const t2 = p.peeknext();
        const type = t2?.type === "ID" ? "ID" : "NUM";

        let val = p.expect(type) as string | number;

        const val1 = val;

        if (typeof val == "string") {
          val = (prop as toolprop.EnumProperty).values[val];
        }

        if (val === undefined) {
          throw new DataPathError("unknown value " + val1);
        }

        if (val in (prop as toolprop.EnumProperty).keys) {
          subkey = (prop as toolprop.EnumProperty).keys[val];
        }

        key = dpath.path;
        obj = !!(lastobj[key] & (val as number));
      } else if (
        t.type === "LSBRACKET" &&
        prop !== undefined &&
        (prop as toolprop.EnumProperty).type & (PropTypes.ENUM | PropTypes.FLAG)
      ) {
        p.expect("LSBRACKET");

        const t2 = p.peeknext();
        const type = t2?.type === "ID" ? "ID" : "NUM";

        let val = p.expect(type) as string | number;

        const val1 = val;

        const enumProp = prop as toolprop.EnumProperty;

        if (typeof val == "string") {
          val = enumProp.values[val];
        }

        if (val === undefined) {
          console.warn(inpath, enumProp.values, val1, prop);
          throw new DataPathError("unknown value " + val1);
        }

        if (val in enumProp.keys) {
          subkey = enumProp.keys[val];
        }

        let bitfield;
        key = dpath.path;

        if (!(enumProp.flag & PropFlags.USE_CUSTOM_GETSET)) {
          bitfield = lastobj ? lastobj[key] : 0;
        } else {
          // XXX
          using execCtx = enumProp.execWithContext();
          execCtx.dataref = lastobj;
          execCtx.datapath = inpath;
          execCtx.ctx = ctx;

          try {
            bitfield = enumProp.getValue();
          } catch (error) {
            util.print_stack(error as Error);

            bitfield = NaN;
          }
        }

        if (lastobj === undefined && !ignoreExistence) {
          throw new DataPathError("no data for path " + inpath);
        } else if (lastobj !== undefined) {
          if (enumProp.type === PropTypes.ENUM) {
            obj = !!(bitfield === val);
          } else {
            obj = !!(bitfield & (val as number));
          }
        }

        p.expect("RSBRACKET");
      } else if (t.type === "LSBRACKET" && prop !== undefined && isVecProperty(prop)) {
        p.expect("LSBRACKET");
        const num = p.expect("NUM");
        p.expect("RSBRACKET");

        subkey = num;

        if (
          prop !== undefined &&
          !(
            (prop as ToolProperty).type &
            (PropTypes.VEC2 | PropTypes.VEC3 | PropTypes.VEC4 | PropTypes.QUAT)
          )
        ) {
          lastobj = obj;
        }

        obj = obj[num];
      } else if (t.type === "LSBRACKET") {
        p.expect("LSBRACKET");

        if (lastobj && lastkey && typeof lastkey === "string" && lastkey.length > 0) {
          lastobj = lastobj[lastkey];
        }

        lastkey = p_key();
        p.expect("RSBRACKET");

        // TODO: test if we can use lastdpath instead
        if (!(prop instanceof DataList)) {
          throw new DataPathError("bad property, not a list");
        }

        obj = prop.get(this, lastobj, lastkey);
        dstruct = prop.getStruct(this, lastobj, lastkey);

        if (!dstruct) {
          throw new DataPathError(inpath + ": list has no entry " + lastkey);
        }

        if (p.peeknext() !== undefined && p.peeknext()?.type === "DOT") {
          p.next();
        }
      }

      if (_i++ > 1000) {
        console.warn("infinite loop in resolvePath parser");
        break;
      }
    }

    if (prop && (prop as ToolProperty).type & (PropTypes.ENUM | PropTypes.FLAG)) {
      (prop as toolprop.EnumProperty).checkMeta();
    }

    return {
      dpath  : lastdpath!,
      parent : lastobj2,
      obj    : lastobj,
      value  : obj,
      key    : lastkey! as string,
      dstruct: dstruct!,
      prop,
      subkey,
      ...(enclosing === undefined ? {} : { enclosing }),
    };
  }

  /** Splits a toolpath's `|Label` and `::Hotkey` suffixes off it. */
  _parsePathOverrides(path: string) {
    return parsePathOverrides(path);
  }

  /** Get tooldef for path, applying any modifications, e.g.:
   *  "app.some_tool()|Label::CustomHotkeyString"
   * */
  getToolDef(toolpath: string): ToolDef {
    const { path, uiname, hotkey } = this._parsePathOverrides(toolpath);

    const cls = this.parseToolPath(path);
    if (cls === undefined) {
      throw new DataPathError('unknown path "' + path + '"');
    }

    const def = cls.tooldef();
    def.uiname = uiname ?? def.uiname ?? path;
    if (hotkey) {
      def.hotkey = hotkey;
    }

    return def;
  }

  getToolPathHotkey(ctx: CTX, toolpath: string) {
    const { path, hotkey } = this._parsePathOverrides(toolpath);

    if (hotkey) {
      return hotkey;
    }

    try {
      return this.#getToolPathHotkey_intern(ctx, path);
    } catch (error) {
      print_stack(error as Error);
      util.console.context("api").log("failed to fetch tool path: " + path);

      return undefined;
    }
  }

  #getToolPathHotkey_intern(ctx: CTX, path: string) {
    const screen = (ctx as any).screen;
    const this2 = this;

    function searchKeymap(keymap: KeyMap) {
      if (keymap === undefined) {
        return undefined;
      }

      let ret: string | undefined;

      function search(cb: (tool: string) => boolean) {
        if (ret) {
          return;
        }

        for (const hk of keymap) {
          if (typeof hk.action === "string" && cb(hk.action)) {
            ret = hk.buildString();
          }
        }
      }

      search((tool) => tool.trim() === path.trim());
      search((tool) => this2._parsePathOverrides(tool).path === path.trim());

      return ret;
    }

    if (screen.sareas.length === 0) {
      return searchKeymap(screen.keymap);
    }

    //client might have its own area subclass with
    //getActiveArea defined (that's encouraged),
    //which is why we don't just call Area.getActiveArea
    const areacls = screen.sareas[0].area.constructor;
    const area = areacls.getActiveArea();

    if (area) {
      for (const keymap of area.getKeyMaps()) {
        const ret = searchKeymap(keymap);

        if (ret !== undefined) {
          return ret;
        }
      }
    }

    //search all other areas
    for (const sarea of screen.sareas) {
      if (!sarea.area) continue;

      for (const keymap of sarea.area.getKeyMaps()) {
        const ret = searchKeymap(keymap);

        if (ret) {
          return ret;
        }
      }
    }

    // then the screen's own keys, which a key press also reaches after the areas'
    const ret = searchKeymap(screen.keymap);
    if (ret) {
      return ret;
    }

    return (this as any).keymap ? searchKeymap((this as any).keymap) : undefined;
  }

  parseToolPath(path: string) {
    try {
      return this.resolveToolPath(path).toolclass;
    } catch (error) {
      if (error instanceof DataPathError) {
        console.warn("warning, bad tool path " + path);
        return undefined;
      } else {
        throw error;
      }
    }
  }

  parseToolArgs(path: string) {
    return this.resolveToolPath(path).args;
  }

  createTool<T extends ToolOp = ToolOp>(ctx: CTX, path: string, inputs: any = {}): T {
    let cls;
    let args;

    if (typeof path == "string") {
      //parseToolPath will raise DataPathError if path is malformed
      const tpath = this.resolveToolPath(path);

      cls = tpath.toolclass;
      args = tpath.args;
    } else {
      cls = path;
      args = {};
    }

    if (!cls) {
      debugger;
      console.error("Unknown tool " + path);
    }

    args = { ...args };

    // feed inputs to invoke
    const tooldef = (cls as any)._getFinalToolDef();
    if (inputs !== undefined) {
      for (const k in inputs) {
        if (!(k in tooldef.inputs)) {
          console.warn(cls!.tooldef().uiname + ': Unknown tool property "' + k + '"');
          continue;
        }

        if (!(k in args)) {
          args[k] = inputs[k];
        }
      }
    }

    const tool = cls!.invoke(ctx, args);

    if (inputs !== undefined) {
      for (const k in inputs) {
        if (!(k in tool.inputs)) {
          console.warn(cls!.tooldef().uiname + ': Unknown tool property "' + k + '"');
          continue;
        }

        (tool.inputs as any)[k].setValue(inputs[k]);
      }
    }

    return tool as T;
  }
}

export function initSimpleController() {
  initToolPaths();
}

let dpt = DataPathSetOp;

export function getDataPathToolOp() {
  return dpt;
}

export function setDataPathToolOp(cls: any) {
  ToolOp.unregister(DataPathSetOp);

  if (!ToolOp.isRegistered(cls)) {
    ToolOp.register(cls);
  }

  dpt = cls;
}

setImplementationClass(DataAPI);
