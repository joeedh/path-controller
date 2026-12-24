import { ToolOp, ToolFlags } from "../toolsys/toolop";
import type { FlagProperty, ToolProperty } from "../toolsys/toolprop";
import {
  PropTypes,
  BoolProperty,
  IntProperty,
  FloatProperty,
  EnumProperty,
  StringProperty,
} from "../toolsys/toolprop";

import * as util from "../util/util";
import { ContextLike } from "./controller_abstract";
import { DataFlags } from "./controller_base";
import { fireEnclosingChange } from "./property_structs";
import { notifyPathChange } from "./pathwatch";

type DataPathSetInputs = {
  dataPath: StringProperty;
  massSetPath: StringProperty;
  fullSaveUndo: BoolProperty;
  flagBit: IntProperty;
  useFlagBit: BoolProperty;
  destType: EnumProperty;
  prop: ToolProperty;
  [k: string]: ToolProperty;
};

export class DataPathSetOp<CTX extends ContextLike = ContextLike> extends ToolOp<
  DataPathSetInputs,
  {},
  CTX
> {
  propType: number;
  _undo: Record<string, unknown> | undefined;
  id: unknown;
  __ctx?: CTX;

  constructor() {
    super();

    this.propType = -1;
    this._undo = undefined;
  }

  setValue(ctx: CTX, val: unknown, object: unknown): void {
    const prop = this.inputs.prop;
    const path = this.inputs.dataPath.getValue() as string;

    if (prop.type & (PropTypes.ENUM | PropTypes.FLAG)) {
      const rdef = ctx.api.resolvePath(ctx, path);
      if (rdef?.subkey !== undefined) {
        let subkey: unknown = rdef.subkey;
        if (typeof subkey === "string") {
          subkey = (rdef.prop as unknown as EnumProperty).enum.values[subkey];
        }

        this.inputs.flagBit.setValue(subkey as number);
        this.inputs.useFlagBit.setValue(true);
      }
    }

    using execCtx = prop.execWithContext();
    execCtx.dataref = object;
    execCtx.ctx = ctx;
    execCtx.datapath = path;

    prop.setValue(val);
  }

  static create<CTX extends ContextLike>(
    ctx: CTX,
    datapath: string,
    value: unknown,
    id: unknown,
    massSetPath?: string
  ): DataPathSetOp<CTX> | undefined {
    const rdef = ctx.api.resolvePath(ctx, datapath);

    if (rdef?.prop === undefined) {
      console.warn("DataPathSetOp failed", rdef, rdef?.prop);
      return;
    }

    const prop = rdef.prop;
    const tool = new DataPathSetOp<CTX>();

    tool.propType = prop.type;
    tool.inputs.destType.setValue(prop.type);

    if ((rdef.dpath?.flag ?? 0) & DataFlags.USE_FULL_UNDO) {
      tool.inputs.fullSaveUndo.setValue(true);
    }

    let mask = PropTypes.FLAG | PropTypes.ENUM;
    mask |= PropTypes.VEC2 | PropTypes.VEC3 | PropTypes.VEC4 | PropTypes.QUAT;

    if (rdef.subkey !== undefined && prop.type & mask) {
      if (prop.type & (PropTypes.ENUM | PropTypes.FLAG)) {
        let i = datapath.length - 1;

        //chop off enum selector
        while (i >= 0 && datapath[i] !== "[" && datapath[i] !== "=") {
          i--;
        }
        // the selector `path == value` ends in two equals signs, not one
        if (i > 0 && datapath[i] === "=" && datapath[i - 1] === "=") {
          i--;
        }

        if (i >= 0) {
          if (!value && prop.type === PropTypes.ENUM) {
            /* This is a no-op. */
            return undefined;
          }

          datapath = datapath.slice(0, i).trim();
        }

        tool.inputs.prop = new IntProperty();
      } else {
        tool.inputs.prop = new FloatProperty();
      }

      let subkey: unknown = rdef.subkey;
      if (typeof subkey !== "number" && prop.type & (PropTypes.ENUM | PropTypes.FLAG)) {
        // fetch the key from the enum/flag value
        subkey = (prop as unknown as EnumProperty).enum.values[subkey as string];
      }

      if (prop.type === PropTypes.FLAG) {
        tool.inputs.flagBit.setValue(subkey as number);
        tool.inputs.useFlagBit.setValue(true);
      }

      if (prop.type === PropTypes.ENUM) {
        value = subkey;
      } else if (prop.type === PropTypes.FLAG) {
        let value2 = ctx.api.getValue(ctx, datapath) as unknown;

        if (typeof value2 !== "number") {
          value2 = typeof value2 === "boolean" ? (value as number) & 1 : 0;
        }

        if (value) {
          value2 = (value2 as number) | (subkey as number);
        } else {
          value2 = (value2 as number) & ~(subkey as number);
        }

        value = value2;
      }
    } else {
      const copy = prop.copy();
      // the app's change callbacks belong to the model's property, which the write reaches
      // through the api; the copy firing them too was a stray extra call (J64)
      delete copy.callbacks.change;
      (tool.inputs as Record<string, unknown>).prop = copy;
    }

    tool.inputs.dataPath.setValue(datapath);

    if (massSetPath) {
      tool.inputs.massSetPath.setValue(massSetPath);
    } else {
      tool.inputs.massSetPath.setValue("");
    }

    tool.id = id;

    tool.setValue(ctx, value, rdef.obj);
    return tool;
  }

  hash(
    massSetPath: string | undefined | null,
    dataPath: string,
    prop: unknown,
    id: unknown
  ): string {
    massSetPath = massSetPath === undefined ? "" : massSetPath;
    massSetPath = massSetPath === null ? "" : massSetPath;

    const ret = "" + massSetPath + ":" + dataPath + ":" + prop + ":" + id;

    return ret;
  }

  hashThis(): string {
    return this.hash(
      this.inputs.massSetPath.getValue() as string,
      this.inputs.dataPath.getValue() as string,
      this.propType,
      this.id
    );
  }

  foldKey(): string {
    return this.hashThis();
  }

  foldFrom(next: this, ctx: CTX): void | Promise<void> {
    //use saved ctx we got from modal start
    const opCtx = this.__ctx ?? ctx;

    const apply = () => {
      this.inputs.prop.setValue(next.inputs.prop.getValue());
      this.inputs.flagBit.setValue(next.inputs.flagBit.getValue());
      this.inputs.useFlagBit.setValue(next.inputs.useFlagBit.getValue());

      this.exec(opCtx);
    };

    // Stays synchronous unless a subclass overrode extendUndo with an async one,
    // since this runs once per drag frame
    const extended = this.extendUndo(opCtx);
    return extended instanceof Promise ? extended.then(apply) : apply();
  }

  /**
   * Snapshots mass-set paths that were not in the set when `undoPre` ran, so a
   * fold can keep that snapshot instead of retaking it.
   *
   * The filter re-evaluates every frame, so an object entering the selection
   * mid-drag gets written by `exec` and would otherwise have nothing to restore.
   * Existing entries are never overwritten — they hold the pre-drag values.
   */
  extendUndo(ctx: CTX): void | Promise<void> {
    const undo = this._undo;

    if (undo === undefined || this.inputs.fullSaveUndo.getValue()) {
      return;
    }

    const massSetPath = (this.inputs.massSetPath.getValue() as string).trim();
    if (!massSetPath) {
      return;
    }

    for (const path of ctx.api.resolveMassSetPaths(ctx, massSetPath)) {
      if (path in undo) {
        continue;
      }

      let val = ctx.api.getValue(ctx, path) as unknown;

      if (typeof val === "object" && val !== null) {
        val = (val as { copy(): unknown }).copy();
      }

      undo[path] = val;
    }
  }

  undoPre(ctx: CTX) {
    if (this.inputs.fullSaveUndo.getValue()) {
      return super.undoPre(ctx);
    }

    if (this.__ctx) ctx = this.__ctx;

    this._undo = {};

    let paths = new Set<string>();

    if ((this.inputs.massSetPath.getValue() as string).trim()) {
      const massSetPath = (this.inputs.massSetPath.getValue() as string).trim();

      paths = new Set(ctx.api.resolveMassSetPaths(ctx, massSetPath) as string[]);
    }

    paths.add(this.inputs.dataPath.getValue() as string);

    for (const path of paths) {
      let val = ctx.api.getValue(ctx, path) as unknown;

      if (typeof val === "object" && val !== null) {
        val = (val as { copy(): unknown }).copy();
      }

      this._undo[path] = val;
    }
  }

  undo(ctx: CTX) {
    if (this.__ctx) ctx = this.__ctx as CTX;

    if (this.inputs.fullSaveUndo.getValue()) {
      return super.undo(ctx);
    }

    for (const path in this._undo) {
      const rdef = ctx.api.resolvePath(ctx, path);

      // a bit or item of an enum is written here, and a whole value through setValue below,
      // which honours a custom setter and notifies
      if (rdef?.subkey && (rdef.prop?.type ?? 0) & (PropTypes.ENUM | PropTypes.FLAG)) {
        const old = (rdef.obj as Record<string, unknown>)[rdef.key as string];
        let key: unknown = rdef.subkey;
        const prop = rdef.prop as unknown as EnumProperty | FlagProperty;

        if (typeof key !== "number") {
          key = prop.enum.values[key as string];
        }

        if (prop.type === PropTypes.FLAG) {
          if (this._undo![path]) {
            rdef.obj[rdef.key as string] |= key as number;
          } else {
            rdef.obj[rdef.key as string] &= ~(key as number);
          }
        } else {
          rdef.obj[rdef.key as string] = key;
        }

        const rprop = rdef.prop as ToolProperty;

        {
          using execCtx = rprop.execWithContext();
          execCtx.dataref = rdef.obj;
          execCtx.datapath = path;
          execCtx.ctx = ctx;

          rprop._fire("change", (rdef.obj as Record<string, unknown>)[rdef.key as string], old);
        }

        fireEnclosingChange(ctx, rdef);
        notifyPathChange(path);
      } else {
        try {
          ctx.api.setValue(ctx, path, this._undo![path]);
        } catch (error) {
          util.print_stack(error as Error);
          console.warn("Failed to set property in undo for DataPathSetOp");
        }
      }
    }
  }

  exec(ctx: CTX): void {
    //use saved ctx we got from modal start
    if (this.__ctx) {
      ctx = this.__ctx;
    }

    const path = this.inputs.dataPath.getValue() as string;
    const massSetPath = (this.inputs.massSetPath.getValue() as string).trim();

    // Throws rather than reporting, so a failed write cannot reach the mass set
    // below and fan a value that did not apply across every selected object
    ctx.api.setValue(ctx, path, this.inputs.prop.getValue());

    if (massSetPath) {
      let value = this.inputs.prop.getValue() as number;
      const useFlagBit = this.inputs.useFlagBit.getValue() as boolean;

      if (useFlagBit && (this.inputs.destType.getValue() as number) === PropTypes.FLAG) {
        const bit = this.inputs.flagBit.getValue() as number;

        value = !!(value & bit) as unknown as number;
      }

      ctx.api.massSetProp(ctx, massSetPath, value);
    }
  }

  modalStart(ctx: CTX) {
    if (ctx.toLocked === undefined) {
      console.warn(
        "Warning: no toLocked in context class, this may lead to subtle undo behaviours"
      );
      console.warn(
        "  (ctx locking creates a copy with values of the context at the time it as locked)"
      );
    }
    this.__ctx = (ctx.toLocked ? ctx.toLocked() : ctx) as typeof this.__ctx;

    //save full, modal ctx
    const result = super.modalStart(this.__ctx!);

    try {
      this.exec(this.__ctx!);
    } finally {
      this.modalEnd(false);
    }

    return result;
  }

  static tooldef() {
    return {
      uiname  : "Property Set",
      toolpath: "app.prop_set",
      icon    : -1,
      flag    : ToolFlags.PRIVATE,
      is_modal: true,
      inputs: {
        dataPath    : new StringProperty(),
        massSetPath : new StringProperty(),
        fullSaveUndo: new BoolProperty(false),
        flagBit     : new IntProperty(),
        useFlagBit  : new BoolProperty(),
        destType    : new EnumProperty(PropTypes.INT, { enum: PropTypes }),
      },
    };
  }
}

ToolOp.register(DataPathSetOp as unknown as Parameters<typeof ToolOp.register>[0]);
