/**
 * Models outside the DataAPI's structs, mounted under a path prefix with `DataAPI.mountModel`.
 * The DataAPI asks `ModelMounts` first in `resolvePath`, `getValue` and `setValue`.
 */
import { PropFlags, PropTypes } from "../toolsys/toolprop_abstract";
import { ToolProperty } from "../toolsys/toolprop";
import type { ToolPropertyTypes } from "../toolsys";
import { DataPath, DataPathError } from "./controller_base";
import { notifyPathChange } from "./pathwatch";
import type { DataStruct } from "./controller";
import type { ContextLike, ResolvePathResult } from "./controller_abstract";

/** Describes one of a model's paths. */
export interface ModelPathInfo {
  /** May be kept and returned again, but widgets may call `setValue` on it. */
  prop: ToolProperty;
  /** The path's last selector: a component as a number, an enum's or flag's key as a string. */
  subkey?: string | number;
}

/** Answers paths from outside the DataAPI's structs. It gets them without the mount's prefix. */
export interface PathModel<CTX = ContextLike> {
  /** Returns undefined, or throws a DataPathError that says why, when there is no such path. */
  describe(ctx: CTX, path: string): ModelPathInfo | undefined;
  getValue(ctx: CTX, path: string): unknown;
  /**
   * One undoable write. Writes with the same `run` are one user action. Copies `value`, which the
   * widget keeps. Clamps to its own range. Throws to refuse.
   */
  setValue(ctx: CTX, path: string, value: unknown, run?: string): void;
  /** A drag on `path` starts. Whatever it returns is passed back to endInteractive. */
  beginInteractive?(ctx: CTX, path: string): unknown;
  /** The drag ended, after its last write. `cancelled` asks the model to take the drag back. */
  endInteractive?(ctx: CTX, token: unknown, cancelled: boolean): void;
  /**
   * `value`, which may not be written yet, as the text a user sees. `exact` keeps every digit,
   * for the clipboard. Returns undefined to let path.ux format it.
   */
  formatNumber?(
    ctx: CTX,
    path: string,
    value: number,
    opts?: { exact?: boolean }
  ): string | undefined;
  /** The number that typed text means, or NaN. Returns undefined to let path.ux parse it. */
  parseNumber?(ctx: CTX, path: string, text: string): number | undefined;
}

/** Pairs the model that answers a path with the path as that model knows it. */
export interface MountedPath<CTX = ContextLike> {
  model: PathModel<CTX>;
  path: string;
}

/** Returns a DataPathError, which a widget takes as a refusal. Keeps any other error as its cause. */
function asDataPathError(error: unknown): DataPathError {
  if (error instanceof DataPathError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new DataPathError(message, { cause: error });
}

/** Returns the name a path ends in, without its selector. */
function lastName(path: string): string {
  return path
    .replace(/\[[^\]]*\]$/, "")
    .split(".")
    .pop()!;
}

/** Keeps one DataAPI's mounted models by prefix. */
export class ModelMounts<CTX extends ContextLike> {
  private readonly models = new Map<string, PathModel<CTX>>();

  mount(prefix: string, model: PathModel<CTX>, root: DataStruct | undefined): () => void {
    if (!/^[A-Za-z_$][\w$]*$/.test(prefix)) {
      throw new Error(`a model's prefix must be one identifier: "${prefix}"`);
    }
    if (this.models.has(prefix)) {
      throw new Error(`a model is already mounted at "${prefix}"`);
    }
    this.checkPrefix(prefix, root);

    this.models.set(prefix, model);
    notifyPathChange();

    let mounted = true;
    return () => {
      if (mounted) {
        mounted = false;
        this.models.delete(prefix);
        notifyPathChange();
      }
    };
  }

  /** Throws when `root` has a member that a mounted model would hide. */
  checkRoot(root: DataStruct | undefined): void {
    for (const prefix of this.models.keys()) {
      this.checkPrefix(prefix, root);
    }
  }

  private checkPrefix(prefix: string, root: DataStruct | undefined): void {
    if (root !== undefined && Object.hasOwn(root.pathmap, prefix)) {
      throw new Error(`"${prefix}" is a member of the root struct`);
    }
  }

  find(path: string): MountedPath<CTX> | undefined {
    if (this.models.size === 0) {
      return undefined;
    }

    path = path.trim();
    if (path.startsWith("/")) {
      path = path.slice(1).trim();
    }
    const dot = path.indexOf(".");
    const model = this.models.get(dot < 0 ? path : path.slice(0, dot));
    return model && { model, path: dot < 0 ? "" : path.slice(dot + 1) };
  }

  /** Builds what `resolvePath` returns. Throws a DataPathError when there is no such path. */
  resolve(ctx: CTX, { model, path }: MountedPath<CTX>, dstruct: DataStruct): ResolvePathResult {
    let info: ModelPathInfo | undefined;
    try {
      info = model.describe(ctx, path);
    } catch (error) {
      throw asDataPathError(error);
    }
    if (info === undefined) {
      throw new DataPathError(`the model has no path "${path}"`);
    }

    const { prop, subkey } = info;
    const name = lastName(path);
    if (!prop.uiname?.trim()) {
      prop.uiname = ToolProperty.makeUIName(name);
    }

    return {
      dpath : new DataPath(name, name, prop),
      parent: undefined,
      obj   : undefined,
      key   : name,
      dstruct,
      prop: prop as ToolPropertyTypes,
      subkey,
      // most callers want only the property, and a read can cost more than the description
      get value() {
        try {
          return model.getValue(ctx, path);
        } catch {
          return undefined;
        }
      },
    };
  }

  getValue(ctx: CTX, { model, path }: MountedPath<CTX>): unknown {
    try {
      const value = model.getValue(ctx, path);
      if (value === undefined && model.describe(ctx, path) === undefined) {
        throw new DataPathError(`the model has no path "${path}"`);
      }
      return value;
    } catch (error) {
      throw asDataPathError(error);
    }
  }

  /** Returns false when there was nothing to write. Throws a DataPathError when refused. */
  setValue(ctx: CTX, { model, path }: MountedPath<CTX>, value: unknown, run?: string): boolean {
    try {
      const info = model.describe(ctx, path);
      if (info === undefined) {
        throw new DataPathError(`the model has no path "${path}"`);
      }
      if (info.prop.flag & PropFlags.READ_ONLY) {
        throw new DataPathError("Tried to set read only property");
      }
      // a key takes a truth value, and false says only that a button went off, as on a struct path
      if (info.prop.type === PropTypes.ENUM && info.subkey !== undefined && !value) {
        return false;
      }
      model.setValue(ctx, path, value, run);
      return true;
    } catch (error) {
      throw asDataPathError(error);
    }
  }
}
