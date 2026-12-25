import type { DataAPI, DataStruct } from "./controller";
import type { ResolvePathResult } from "./controller_abstract";

/** Builds, on the api passed in, the struct a path continues into past a property of one type. */
export type PropertyStructBuilder = (api: DataAPI) => DataStruct;

const builders = new Map<string, PropertyStructBuilder>();
const built = new WeakMap<DataAPI, Map<string, DataStruct>>();

/**
 * Lets a path continue past a property whose `type` is `propType` with a dot, into the struct `build` maps
 * for the property's value. Each api calls `build` once, the first time it resolves such a path.
 */
export function registerPropertyStruct(propType: string, build: PropertyStructBuilder): void {
  builders.set(propType, build);
}

/** The struct `api` continues into past a property of `propType`, built the first time. */
export function propertyStructOf(api: DataAPI, propType: string): DataStruct | undefined {
  let structs = built.get(api);
  const known = structs?.get(propType);
  if (known !== undefined) {
    return known;
  }

  const build = builders.get(propType);
  if (build === undefined) {
    return undefined;
  }

  const st = build(api);
  if (structs === undefined) {
    structs = new Map();
    built.set(api, structs);
  }
  structs.set(propType, st);
  return st;
}

/**
 * Fires the `change` callbacks of the property a path continued past, as a write of the property
 * itself would. Its value is the object the write changed in place, so the old and new values are
 * the same object.
 */
export function fireEnclosingChange(ctx: unknown, res: ResolvePathResult): void {
  const encl = res.enclosing;
  if (encl === undefined) {
    return;
  }

  using execCtx = encl.prop.execWithContext();
  execCtx.dataref = encl.owner;
  execCtx.datapath = encl.path;
  execCtx.ctx = ctx;

  encl.prop._fire("change", encl.value, encl.value);
}

/**
 * Fires the `change` callbacks of the property at `path`, whose value a tool changed in place, and
 * wakes the path's watchers.
 */
export function notifyPropertyChanged(ctx: unknown, api: DataAPI, path: string): void {
  const res = api.resolvePath(ctx as never, path);
  const prop = res?.prop;
  if (res !== undefined && prop !== undefined && "_fire" in prop) {
    const value = (res.obj as Record<string, unknown>)[res.key as string];
    using execCtx = prop.execWithContext();
    execCtx.dataref = res.obj;
    execCtx.datapath = path;
    execCtx.ctx = ctx;

    prop._fire("change", value, value);
  }
  api.notifyChange(path);
}
