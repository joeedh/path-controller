import { print_stack } from "../util/util";

import {
  ToolDef,
  ToolOp,
  ToolPropertyBase,
  ToolRefusedError,
  Curve,
  Elements,
  Enum,
  Numeric,
  Vector,
} from "../toolsys";
import { DataFlags, DataList, DataPath, DataPathError } from "./controller_base";
import { defaultRegistry } from "../toolsys/toolregistry";
import { Parser, splitToolPath } from "../toolsys/toolpath_parser";
import type { ParseToolPathResult } from "../toolsys/toolpath_parser";
import type { ToolRegistry } from "../toolsys/toolregistry";
import type { ToolStartOptions } from "../toolsys/gesture";
import type { AnyToolHandler } from "../toolsys/toolhandler";
import { isBitfield, itemsOf } from "./item_props";
import { notifyPathChange } from "./pathwatch";
import { fireEnclosingChange } from "./property_structs";
import { reportRefusal } from "../toolsys/refusal";
import { activityOn, noteToolSpelling } from "../toolsys/activity";
import type { DataAPI, DataStruct } from "./controller";

/** The `Vector` of a property whose value has numbered components. A `DataList` has no categories. */
const vectorOf = (prop: unknown) =>
  prop instanceof ToolPropertyBase && prop.has(Vector) ? prop.vector : undefined;
const isVector = (prop: unknown) => vectorOf(prop) !== undefined;

export type ToolOpAny = ToolOp<any, any, any> | ToolOp;

/** A refused tool is an expected outcome of an unexpected route, so it reports as a sentence. */
function reportToolError(error: unknown, ctx?: unknown): void {
  if (ToolRefusedError.is(error)) {
    reportRefusal(error, ctx);
    return;
  }

  print_stack(error as Error);
}

// this interface exists to avoid circular type references, bleh
export interface IToolStack {
  head: Promise<ToolOpAny | undefined>;
  /** The same op as `head`, without the wait. */
  headOp: ToolOpAny | undefined;
  /** True while an operation holds the lock. */
  readonly locked: boolean;
  [k: number]: ToolOpAny;
  length: number;
  cur: number;
  limitMemory(maxmem?: number, ctx?: unknown): number;
  calcMemSize(ctx?: unknown): number;
  setRestrictedToolContext(ctx: unknown): void;
  reset(ctx?: unknown): void;
  execOrRedo(ctx: unknown, tool: ToolOpAny, compareInputs?: boolean): Promise<boolean>;
  execTool(
    ctx: unknown,
    toolop: ToolOpAny,
    event?: PointerEvent,
    options?: ToolStartOptions
  ): Promise<void>;
  /** The running handler of the gesture that `op` is in, if any. */
  gestureOf(op: ToolOpAny): AnyToolHandler | undefined;
  /** Runs the op, or folds it into a matching head; true when it pushed. */
  foldOrExec(ctx: unknown, toolop: ToolOpAny): Promise<boolean>;
  toolCancel(ctx: unknown, toolop: ToolOpAny): void;
  undo(ctx: unknown): Promise<void>;
  redo(ctx: unknown): Promise<void>;
  rerun(tool?: ToolOpAny): Promise<void>;
  save(): number[];
  rewind(): Promise<this>;
  replay(cb?: (ctx: unknown) => unknown, onStep?: () => unknown): Promise<unknown>;
}

/**
 * What a tool and the data API need of an app's context. A UI library merges what it adds into this
 * interface, as path.ux does with `screen`.
 */
export interface ContextLike<AppState = any, TS extends IToolStack = IToolStack> {
  state: AppState;
  api: DataAPI<this>;
  toolstack: TS;
  toLocked?(): this;
}

/**
 * Result of resolvePath().
 */
export interface ResolvePathResult {
  dpath: DataPath;
  parent: any;
  obj: any;
  value: any;
  key: string;
  dstruct: DataStruct;
  prop?: ToolPropertyBase;
  subkey?: string | number;
  mass_set?: string;
  /** The property the path walked into, when it continued past one (see `registerPropertyStruct`). */
  enclosing?: EnclosingProperty;
}

/** The property a path continued past, such as the curve in `brush.falloff.active.deg`. */
export interface EnclosingProperty {
  dpath: DataPath;
  prop: ToolPropertyBase;
  /** The object that holds the property. */
  owner: unknown;
  /** The property's value, which the rest of the path walked into. */
  value: unknown;
  /** The path up to and including the property, such as `brush.falloff`. */
  path: string;
}

/**
 * What may be done with the value at a path. A path that continues past a property allows no more
 * than that property does, so the degree of a read-only curve is read-only.
 */
export function pathAccess(rdef: ResolvePathResult | undefined): {
  readOnly: boolean;
  undo: boolean;
} {
  // a list has no `access`
  const { access }: Partial<ToolPropertyBase> = rdef?.prop ?? {};
  const outer = rdef?.enclosing?.prop.access;
  return {
    readOnly: Boolean(access?.readOnly || outer?.readOnly),
    undo    : (access?.undo ?? true) && (outer?.undo ?? true),
  };
}

/** Whether the app gave the path a getter or a setter. The `length` of a list has no `dpath`. */
const hasCustomGetSet = (rdef: ResolvePathResult) =>
  ((rdef.dpath?.flag ?? 0) & DataFlags.USE_CUSTOM_GETSET) !== 0;

/** What a merged toolpath resolves to, and which registry supplied it. */
export interface ToolPathEntry {
  cls: typeof ToolOp;
  registry: ToolRegistry;
}

export class ModelInterface<CTX extends ContextLike = ContextLike> {
  prefix: string;

  private _registries: ToolRegistry[];

  /** Built on demand from `_registries`, and dropped whenever one of them changes. */
  private _toolPaths: Map<string, ToolPathEntry> | undefined;

  constructor() {
    this.prefix = "";
    this._registries = [defaultRegistry];
  }

  /**
   * The tool tables this api resolves toolpaths and tool defaults against, in the order
   * they are merged. Listing a second registry is how a subsystem gets its own namespace
   * without losing the built-ins, and two APIs may order the same two registries
   * differently.
   */
  get registries(): ToolRegistry[] {
    return this._registries;
  }

  set registries(registries: ToolRegistry[]) {
    this._registries = [...registries];
    this.invalidateToolPaths();
  }

  /** The first listed registry. Assigning replaces it rather than the whole list. */
  get registry(): ToolRegistry {
    return this._registries[0];
  }

  set registry(registry: ToolRegistry) {
    this._registries[0] = registry;
    this.invalidateToolPaths();
  }

  /**
   * Every toolpath the listed registries offer, merged in list order. A toolpath names
   * one tool within one api, which is what makes the bare string usable as an identity.
   */
  get toolPaths(): ReadonlyMap<string, ToolPathEntry> {
    if (this._toolPaths === undefined) {
      this._toolPaths = this._mergeToolPaths();
    }

    return this._toolPaths;
  }

  /** Whether the defaults tree still describes what the listed registries hold. */
  protected _toolDefaultsDirty = true;

  /**
   * Drops the merged table, so the next read rebuilds it. The defaults tree is derived
   * from the same table, so it owes a rebuild too.
   */
  invalidateToolPaths(): void {
    this._toolPaths = undefined;
    this.invalidateToolDefaults();
  }

  /** Marks the defaults tree as owing a rebuild, which the next read does. */
  invalidateToolDefaults(): void {
    this._toolDefaultsDirty = true;
  }

  /**
   * Merging is also the collision scan, which is why a stale table is dropped and rebuilt
   * rather than rescanned in place: a rescan cannot see a duplicate it introduces.
   */
  private _mergeToolPaths(): Map<string, ToolPathEntry> {
    const merged = new Map<string, ToolPathEntry>();
    const macroKeys = new Set<string>();

    const claim = (path: string, cls: typeof ToolOp, registry: ToolRegistry, macro: boolean) => {
      const held = merged.get(path);

      if (held === undefined) {
        merged.set(path, { cls, registry });
        if (macro) {
          macroKeys.add(path);
        }
        return;
      }

      // A macro key is structural, so two registries holding one is two macros of the
      // same shape and the first stands. Everything else has no principled winner
      if (macro || macroKeys.has(path)) {
        return;
      }

      // Not a DataPathError: `parseToolPath` answers undefined for one of those, and a
      // collision is a wiring mistake rather than a path that does not resolve
      throw new Error(
        `two registries offer the tool "${path}": ` +
          `${held.registry.structName} and ${registry.structName}`
      );
    };

    for (const registry of this._registries) {
      const paths = registry.ensurePaths();

      for (const path in paths) {
        claim(path, paths[path], registry, false);
      }

      for (const key in registry.macros) {
        const cls = registry.macros[key];

        // The bootstrap class the ToolOp constructor asks for carries no shape yet
        if (cls.ready) {
          claim(key, cls as unknown as typeof ToolOp, registry, true);
        }
      }
    }

    return merged;
  }

  /**
   * Resolves `"some.tool(a=1)"` against the merged table. A miss rebuilds it first, since
   * a registry that never had `buildAPI` run against it cannot have said it changed.
   */
  resolveToolPath(str: string, checkExists: boolean = true): ParseToolPathResult {
    const { path, argsStr } = splitToolPath(str);

    let entry = this.toolPaths.get(path);

    if (entry === undefined) {
      this.invalidateToolPaths();
      entry = this.toolPaths.get(path);
    }

    if (entry === undefined && checkExists) {
      throw new DataPathError("unknown tool " + path);
    }

    let args: Record<string, unknown>;

    try {
      args = Parser.parse(argsStr) as Record<string, unknown>;
    } catch (error) {
      console.log(error);
      throw new DataPathError(`"${str}"
  ${(error as Error).message}`);
    }

    if (entry !== undefined) {
      // Parsed here for validation; the invoke static parses them again
      args = entry.cls.parseArgs(args);
    }

    return { toolclass: entry?.cls, args };
  }

  getToolDef(path: string): ToolDef | undefined {
    throw new Error("implement me");
  }

  getToolPathHotkey(ctx: CTX, path: string): string | undefined {
    return undefined;
  }

  createTool<T extends ToolOp = ToolOp>(
    ctxOrPath: ContextLike | string,
    pathOrInputs?: string | Record<string, unknown>,
    inputsOrUnused?: Record<string, unknown> | unknown,
    unused?: unknown
  ): T {
    throw new Error("implement me");
  }

  //returns tool class, or undefined if one cannot be found for path
  parseToolPath(path: string): typeof ToolOp | undefined {
    throw new Error("implement me");
  }

  /**
   * runs .undo,.redo if toolstack head is same as tool
   *
   * otherwise, .execTool(ctx, tool) is called.
   *
   * @param compareInputs : check if toolstack head has identical input values, defaults to false
   * */
  execOrRedo(ctx: CTX, toolop: ToolOp, compareInputs: boolean = false): unknown {
    return ctx.toolstack.execOrRedo(ctx, toolop, compareInputs);
  }

  /**
   *  Note: modal tools resolve on aquiring the modal stack,
   *  not tool modal end.
   */
  execTool<T extends ToolOpAny | unknown = unknown>(
    ctx: CTX,
    path: string | (T extends ToolOpAny ? T : ToolOpAny),
    inputs?: T extends ToolOpAny ? Partial<ReturnType<T["getInputs"]>> : Record<string, any>,
    unused?: unknown,
    event?: PointerEvent | undefined,
    resolveBeforeRun = false
  ): Promise<T extends ToolOpAny ? T : ToolOpAny> {
    type Tool = T extends ToolOpAny ? T : ToolOpAny;

    return new Promise((accept, reject) => {
      let tool: string | Tool = path;

      try {
        if (typeof tool == "string" || !(tool instanceof ToolOp)) {
          tool = this.createTool<Tool>(ctx, tool as string, inputs, unused);
          if (activityOn && typeof path === "string") {
            noteToolSpelling(tool, path);
          }
        }
      } catch (error) {
        print_stack(error as Error);
        reject(error);
        return;
      }

      if (typeof path !== "string") {
        // assign inputs since we didn't go through createTool
        for (const k in inputs) {
          if (!(k in tool.inputs)) {
            console.warn('Unknown tool property "' + k + '"', "in tool", tool);
            continue;
          }
          tool.inputs[k].setValue(inputs[k]);
        }
      }

      if (resolveBeforeRun) {
        //give client a chance to change tool instance directly
        accept(tool);
      }

      //execute
      try {
        if (!resolveBeforeRun) {
          // have tool resolve after execution
          ctx.toolstack
            .execTool(ctx, tool, event)
            .then(() => accept(tool))
            .catch(reject);
        } else {
          // The caller already has the instance, so nothing else can receive this rejection
          ctx.toolstack.execTool(ctx, tool, event).catch((error) => reportToolError(error, ctx));
        }
      } catch (error) {
        //for some reason chrome is suppressing errors
        reportToolError(error, ctx);
        reject(error);
        throw error;
      }
    });
  }

  //used by simple_controller.js for tagging error messages
  pushReportContext(name: string): void {}

  //used by simple_controller.js for tagging error messages
  popReportContext(): void {}

  static toolRegistered(tool: typeof ToolOp): boolean {
    throw new Error("implement me");
  }

  static registerTool(tool: typeof ToolOp): void {
    throw new Error("implement me");
  }

  //not yet supported by path.ux's controller implementation
  massSetProp(ctx: CTX, mass_set_path: string, value: unknown): void {
    throw new Error("implement me");
  }

  /** takes a mass_set_path and returns an array of individual paths */
  resolveMassSetPaths(ctx: CTX, mass_set_path: string): string[] {
    throw new Error("implement me");
  }

  /**
   * @example
   *
   * return {
   *   obj      : [object owning property key]
   *   parent   : [parent of obj]
   *   key      : [property key]
   *   subkey   : used by flag properties, represents a key within the property
   *   value    : [value of property]
   *   prop     : [optional toolprop.ToolPropertyBase representing the property definition]
   *   struct   : [optional datastruct representing the type, if value is an object]
   *   mass_set : mass setter string, if controller implementation supports it
   * }
   */
  resolvePath(
    ctx: CTX,
    path: string,
    ignoreExistence?: boolean,
    rootStruct?: unknown
  ): ResolvePathResult | undefined {
    return undefined;
  }

  setValue<T = unknown>(ctx: CTX, path: string, val: T, rootStruct?: unknown): void {
    const res = this.resolvePath(ctx, path, undefined, rootStruct)!;
    const prop = res.prop;

    if (prop?.access?.readOnly) {
      throw new DataPathError("Tried to set read only property");
    }

    const items = itemsOf(prop);
    const itemValue = (subkey: string | number) => items!.values[subkey] as number;

    if (prop !== undefined && hasCustomGetSet(res)) {
      using execCtx = prop.execWithContext();
      execCtx.dataref = res.obj;
      execCtx.ctx = ctx;
      execCtx.datapath = path;

      if (res.subkey !== undefined) {
        let val2: any = prop.getValue();
        if (typeof val2 === "object" && val2 !== null && "copy" in val2) {
          val2 = (val2 as { copy(): unknown }).copy();
        }

        if (items && isBitfield(prop)) {
          if (val) {
            val2 = (val2 as number) | itemValue(res.subkey);
          } else {
            val2 = (val2 as number) & ~itemValue(res.subkey);
          }

          val = val2;
        } else if (items) {
          val = items.values[res.subkey] as T;
        } else {
          val2[res.subkey] = val;
          val = val2;
        }
      }

      prop.setValue(val);
      fireEnclosingChange(ctx, res);
      notifyPathChange(path);
      return;
    }

    if (prop !== undefined) {
      // a list has no categories
      const known = prop instanceof ToolPropertyBase ? prop : undefined;
      if (known?.has(Curve) && !val) {
        throw new DataPathError("can't set curve data to nothing");
      }

      if (typeof val === "number" && known?.has(Numeric)) {
        const [min, max] = known.numeric.range;
        const single = !isVector(prop) || res.subkey !== undefined;

        if (single && !(min === 0 && max === 0)) {
          val = Math.min(Math.max(val, min), max) as T;
        }
      }
    }

    const old = res.obj[res.key];

    if (res.subkey !== undefined && items && !isBitfield(prop)) {
      const ival = items.values[res.subkey];

      if (val) {
        res.obj[res.key] = ival;
      }
    } else if (items && isBitfield(prop)) {
      if (res.subkey !== undefined) {
        const ival = itemValue(res.subkey);

        if (val) {
          res.obj[res.key] = (res.obj[res.key] as number) | ival;
        } else {
          res.obj[res.key] = (res.obj[res.key] as number) & ~ival;
        }
      } else if (typeof val === "number" || typeof val === "boolean") {
        val = (typeof val === "boolean" ? (val as unknown as number) & 1 : val) as T;

        res.obj[res.key] = val;
      } else {
        throw new DataPathError("Expected a number for a bitmask property");
      }
    } else if (res.subkey !== undefined && isVector(res.prop)) {
      if (res.key !== "") {
        (res.obj[res.key] as Record<string, unknown>)[res.subkey] = val;
      } else {
        res.obj[res.subkey] = val;
      }
    } else if (res.key === "" && isVector(res.prop)) {
      for (let i = 0; i < (res.obj as unknown as unknown[]).length; i++) {
        (res.obj as Record<number, unknown>)[i] = (val as Record<number, unknown>)[i];
      }
    } else if (!(prop !== undefined && prop instanceof DataList)) {
      res.obj[res.key] = val;
    }

    if (prop !== undefined && prop instanceof DataList) {
      prop.set(this, res.obj, res.key, val);
    } else if (prop !== undefined) {
      using execCtx = prop.execWithContext();
      execCtx.dataref = res.obj;
      execCtx.datapath = path;
      execCtx.ctx = ctx;

      prop._fire("change", res.obj[res.key], old);
    }

    fireEnclosingChange(ctx, res);
    notifyPathChange(path);
  }

  getDescription(ctx: CTX, path: string): string {
    const rdef = this.resolvePath(ctx, path);
    if (rdef === undefined) {
      throw new DataPathError("invalid path " + path);
    }

    const { prop } = rdef;
    if (!(prop instanceof ToolPropertyBase)) {
      return "";
    }

    if (rdef.subkey !== undefined) {
      let subkey: string | number = rdef.subkey;

      const vector = vectorOf(prop);
      if (vector) {
        const description = vector.descriptions?.[Number(subkey)];
        if (description !== undefined) {
          return description;
        }
      } else if (prop.has(Enum)) {
        if (!(subkey in prop.enum.values) && subkey in prop.enum.keys) {
          subkey = prop.enum.keys[subkey];
        }
        if (subkey in prop.enum.descriptions) {
          return prop.enum.descriptions[subkey];
        }
      } else if (prop.has(Elements)) {
        const val = rdef.value;
        if (typeof val === "object" && val instanceof ToolPropertyBase) {
          return val.description ?? "";
        }
      }
    }

    return prop.description ? prop.description : (prop.uiname ?? "");
  }

  validPath(ctx: CTX, path: string, rootStruct?: unknown): boolean {
    try {
      this.getValue(ctx, path, rootStruct);
      return true;
    } catch (error) {
      if (!(error instanceof DataPathError)) {
        throw error;
      }
    }

    return false;
  }

  getPropName(ctx: CTX, path: string): string {
    let i = path.length - 1;
    while (i >= 0 && path[i] !== ".") {
      i--;
    }

    path = path.slice(i + 1, path.length).trim();

    if (path.endsWith("]")) {
      i = path.length - 1;
      while (i >= 0 && path[i] !== "[") {
        i--;
      }

      path = path.slice(0, i).trim();

      return this.getPropName(ctx, path);
    }

    return path;
  }

  getValue<T = unknown>(ctx: CTX, path: string, rootStruct?: T): T | undefined {
    if (typeof ctx == "string") {
      throw new Error("You forgot to pass context to getValue");
    }

    const ret = this.resolvePath(ctx, path, undefined, rootStruct);

    if (ret === undefined) {
      throw new DataPathError("invalid path " + path);
    }

    const { prop } = ret;

    //resolvePath handles the case of vector properties with custom callbacks for us
    //(and possibly all the other cases too, need to check)
    if (prop !== undefined && hasCustomGetSet(ret) && !isVector(prop)) {
      // set up `this` context for any getter callbacks
      let val: unknown;
      {
        using execCtx = prop.execWithContext();
        execCtx.dataref = ret.obj;
        execCtx.datapath = path;
        execCtx.ctx = ctx;
        val = prop.getValue();
      }

      const items = itemsOf(prop);
      if (items && typeof val === "string" && val in items.values) {
        val = items.values[val];
      }

      if (items && ret.subkey) {
        const item = items.values[ret.subkey];
        val = isBitfield(prop) ? (val as number) & (item as number) : val === item;
      }

      return val as T;
    }

    return ret.value;
  }
}
