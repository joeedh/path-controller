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
import { ToolPropertyBase } from "../toolsys/toolprop";
import { parsePathOverrides } from "./path_overrides";
import { print_stack } from "../util/util";
import { ToolOp, ToolDef } from "../toolsys/toolop";
import type { IToolOpConstructor } from "../toolsys/toolop";
import * as util from "../util/util";
import { initToolPaths } from "../toolsys/toolpath";
import { defaultsFor } from "../toolsys/toolregistry";
import { ToolPropertyCache } from "../toolsys/tooldefaults";
import { DataPathSetOp } from "./controller_ops";

import {
  DataPath,
  DataFlags,
  DataPathError,
  getTempProp,
  DataList,
  setImplementationClass,
} from "./controller_base";
import { ContextLike, ModelInterface, ResolvePathResult } from "./controller_abstract";
import { DataStruct } from "./data_struct";
import { pathParser, withPathParser } from "./path_lexer";
import {
  DataPathWatcher,
  DataPathWatcherOpts,
  PathWatchCallback,
  notifyPathChange,
} from "./pathwatch";
import { ModelMounts } from "./path_model";
import type { MountedPath, PathModel } from "./path_model";
import { CLS_API_KEY_CUSTOM, PathResolver } from "./path_resolver";
import { propertyStructOf } from "./property_structs";
import { createToolAt, findToolHotkey } from "./tool_from_path";

declare global {
  interface SymbolConstructor {
    ToolID: symbol;
  }
}

export * from "./controller_base";
export * from "./pathwatch";
export { DataStruct } from "./data_struct";
export type { DataStructAny } from "./data_struct";
export { pathParser } from "./path_lexer";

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

  useDefault(cls: IToolOpConstructor, key: string, prop: ToolPropertyBase): boolean {
    return defaultsFor(cls).useDefault(cls, key, prop);
  }

  has(cls: IToolOpConstructor, key: string, prop: ToolPropertyBase): boolean {
    return defaultsFor(cls).has(cls, key, prop);
  }

  get<T>(cls: IToolOpConstructor, key: string, prop: ToolPropertyBase<T>): T | undefined {
    return defaultsFor(cls).get(cls, key, prop);
  }

  set<T>(cls: IToolOpConstructor, key: string, prop: ToolPropertyBase<T>): void {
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
   * The struct a path continues into past a property whose `type` is `propType` (see
   * `registerPropertyStruct`), built on this api the first time it is asked for.
   */
  propertyStruct(propType: string): DataStruct | undefined {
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

        if (prop.access.private || prop.access.readOnly) {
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

        prop2.uiname = ToolPropertyBase.makeUIName(uiname);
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
    let ret: ResolvePathResult | undefined;

    if (inpath[0] === "/") {
      inpath = inpath.slice(1, inpath.length).trim();
    }

    this.lastResolveError = undefined;
    const mounted = dstruct === undefined ? this.modelOf(inpath) : undefined;

    try {
      ret = mounted
        ? this._mounts.resolve(ctx, mounted, this._mountedStruct)
        : withPathParser((parser) =>
            this.resolvePath_intern(ctx, inpath, ignoreExistence, parser, dstruct)
          );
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

    if (ret?.prop && ret.dpath && ret.dpath.flag & DataFlags.USE_CUSTOM_PROP_GETTER) {
      ret.prop = this.getPropOverride(ctx, inpath, ret.dpath, ret.obj);
    }

    if (ret?.prop && ret.dpath?.ui_name_get) {
      const dummy = {
        datactx : ctx,
        datapath: inpath,
        dataref : ret.obj,
      };

      const name = ret.dpath.ui_name_get.call(dummy as unknown as ToolPropertyBase);

      ret.prop.uiname = "" + name;
    }

    return ret;
  }

  getPropOverride<P extends ToolPropertyBase>(
    ctx: CTX,
    path: string,
    dpath: DataPath,
    obj: any,
    prop = dpath.data as ToolPropertyBase
  ): P {
    using execCtx = prop.execWithContext();
    execCtx.ctx = ctx;
    execCtx.datapath = path;
    execCtx.dataref = obj;

    const newprop = getTempProp(prop.constructor as new () => P);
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
    dstruct = dstruct || this.rootContextStruct;

    return new PathResolver(this, ctx, inpath, ignoreExistence, p, dstruct).resolve();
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
      return findToolHotkey(this, ctx, path);
    } catch (error) {
      print_stack(error as Error);
      util.console.context("api").log("failed to fetch tool path: " + path);

      return undefined;
    }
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
    return createToolAt(this, ctx, path, inputs);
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
