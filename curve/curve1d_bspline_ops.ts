import { ToolOp, PropertySlots, UndoFlags, type CanRunResult } from "../toolsys/toolop";
import { ToolHandler, type GestureStart } from "../toolsys/toolhandler";
import {
  BoolProperty,
  EnumProperty,
  FloatProperty,
  IntProperty,
  StringProperty,
  Vec2Property,
} from "../toolsys/toolprop";
import { Vector2 } from "../util/vectormath";
import { pathAccess, type ContextLike } from "../controller/controller_abstract";
import type { DataAPI } from "../controller/controller";
import { notifyPropertyChanged } from "../controller/property_structs";
import { CurveFlags } from "./curve1d_base";
import type { BSplineCurve, Curve1DPoint } from "./curve1d_bspline";
import {
  RecalcFlags,
  SplineTemplates,
  type BSplineCurveParent,
  type Curve1DObject,
  type CurveToolContext,
} from "./curve1d_bspline_shared";

/** Tells the curve's property and its watchers that a tool changed the curve in place. */
function notifyCurve(ctx: unknown, path: string | undefined) {
  if (path) {
    notifyPropertyChanged(ctx, (ctx as CurveToolContext).api as unknown as DataAPI, path);
  }
}

/** Whether the curve at `path` is read-only, or lies under a read-only property. */
function curveIsReadOnly(ctx: unknown, path: string | undefined): boolean {
  if (!path) {
    return false;
  }
  const api = (ctx as CurveToolContext).api as unknown as DataAPI;
  return pathAccess(api.resolvePath(ctx as never, path)).readOnly;
}

/** Refuses a curve tool whose curve is read-only, since every curve tool changes it in place. */
function curveToolCanRun(ctx: ContextLike, toolop?: ToolOp): CanRunResult {
  const inputs = toolop?.inputs as { dataPath?: StringProperty } | undefined;
  const path = inputs?.dataPath?.getValue();
  return curveIsReadOnly(ctx, path) ? { reason: "The curve is read-only" } : true;
}

export class Curve1dBSplineOpBase<
  Inputs extends PropertySlots = {},
  Outputs extends PropertySlots = {},
  CTX extends ContextLike = ContextLike,
> extends ToolOp<Inputs & { dataPath: StringProperty }, Outputs, CTX> {
  static override tooldef() {
    return {
      inputs: {
        dataPath: new StringProperty(),
      },
      outputs: {},
    };
  }

  _undo: Curve1DObject | undefined = undefined;

  static override canRun(ctx: ContextLike, toolop?: ToolOp): CanRunResult {
    return curveToolCanRun(ctx, toolop);
  }

  /** The curve the tool edits, or undefined when it is read-only, which `exec` checks again. */
  editableCurve(ctx: CTX): Curve1DObject | undefined {
    return curveIsReadOnly(ctx, this.getInputs().dataPath) ? undefined : this.getCurve1d(ctx);
  }

  undoPre(ctx: CTX) {
    const curve1d = this.getCurve1d(ctx);
    if (curve1d) {
      this._undo = curve1d.copy();
    } else {
      this._undo = undefined;
    }
  }

  undo(ctx: CTX) {
    const curve1d = this.getCurve1d(ctx);
    if (curve1d && this._undo) {
      curve1d.load(this._undo);
      curve1d._fireEvent("update", curve1d);
      notifyCurve(ctx, this.getInputs().dataPath);
    }
  }

  getCurve1d(ctx: CTX): Curve1DObject | undefined {
    const { dataPath } = this.getInputs();

    let curve1d: Curve1DObject | undefined;
    try {
      curve1d = (
        ctx as { api: { getValue(ctx: unknown, path: unknown): Curve1DObject } }
      ).api.getValue(ctx, dataPath) as Curve1DObject;
    } catch (error: unknown) {
      console.error((error as Error).stack);
      console.error((error as Error).message);
      console.error("Failed to lookup curve1d property at path ", dataPath);
      return;
    }

    return curve1d;
  }

  execPost(ctx: CTX) {
    const curve1d = this.getCurve1d(ctx);
    if (curve1d) {
      curve1d._fireEvent("update", curve1d);
      notifyCurve(ctx, this.getInputs().dataPath);
    }
  }
}

export class Curve1dBSplineResetOp<
  CTX extends ContextLike = ContextLike,
> extends Curve1dBSplineOpBase<{}, {}, CTX> {
  static override tooldef() {
    return {
      ...super.tooldef(),
      toolpath: "curve1d.reset_bspline",
    };
  }

  exec(ctx: CTX) {
    const curve1d = this.editableCurve(ctx);
    if (curve1d) {
      curve1d.generators.active.reset();
    }
  }
}

ToolOp.register(Curve1dBSplineResetOp);

export class Curve1dBSplineLoadTemplOp<
  CTX extends ContextLike = ContextLike,
> extends Curve1dBSplineOpBase<
  {
    template: EnumProperty;
  },
  {},
  CTX
> {
  static override tooldef() {
    const def = super.tooldef();
    return {
      ...def,
      toolpath: "curve1d.bspline_load_template",
      inputs: {
        ...def.inputs,
        template: new EnumProperty(SplineTemplates.SMOOTH, { enum: SplineTemplates }),
      },
    };
  }

  exec(ctx: CTX) {
    const curve1d = this.editableCurve(ctx);
    const { template } = this.getInputs();

    if (curve1d) {
      curve1d.generators.active.loadTemplate(template as number);
    }
  }
}

ToolOp.register(Curve1dBSplineLoadTemplOp);

/** Deletes the point whose id is `point`, or the selected points when `point` is -1 (D7). */
export class Curve1dBSplineDeleteOp<
  CTX extends ContextLike = ContextLike,
> extends Curve1dBSplineOpBase<{ point: IntProperty }, {}, CTX> {
  static override tooldef() {
    const def = super.tooldef();
    return {
      ...def,
      toolpath: "curve1d.bspline_delete_point",
      inputs: {
        ...def.inputs,
        point: new IntProperty(-1),
      },
    };
  }

  exec(ctx: CTX) {
    const curve1d = this.editableCurve(ctx);
    if (curve1d) {
      const { point } = this.getInputs();
      curve1d.generators.active.deletePoint(point !== undefined && point >= 0 ? point : undefined);
    }
  }
}

ToolOp.register(Curve1dBSplineDeleteOp);

export class Curve1dBSplineSelectOp<
  CTX extends ContextLike = ContextLike,
> extends Curve1dBSplineOpBase<
  {
    point: IntProperty;
    state: BoolProperty;
    unique: BoolProperty;
  },
  {},
  CTX
> {
  static override tooldef() {
    const def = super.tooldef();
    return {
      ...def,
      toolpath: "curve1d.bspline_select_point",
      // selection is view state, as elsewhere; a curve step stores it along with the points
      undoflag: UndoFlags.NO_UNDO,
      inputs: {
        ...def.inputs,
        point : new IntProperty(-1),
        state : new BoolProperty(true),
        unique: new BoolProperty(true),
      },
    };
  }

  exec(ctx: CTX) {
    const curve1d = this.editableCurve(ctx);

    if (curve1d) {
      const bspline = curve1d.generators.active;
      const { point, state, unique } = this.getInputs();

      for (const p of bspline.points) {
        if (p.eid === point) {
          if (state) {
            p.flag |= CurveFlags.SELECT;
          } else {
            p.flag &= ~CurveFlags.SELECT;
          }
        } else if (unique) {
          p.flag &= ~CurveFlags.SELECT;
        }
      }

      curve1d._fireEvent("select", bspline);
    }
  }
}

ToolOp.register(Curve1dBSplineSelectOp);

export class Curve1dBSplineAddOp<
  CTX extends ContextLike = ContextLike,
> extends Curve1dBSplineOpBase<
  {
    x: FloatProperty;
    y: FloatProperty;
  },
  {},
  CTX
> {
  static override tooldef() {
    const def = super.tooldef();
    return {
      ...def,
      toolpath: "curve1d.bspline_add_point",
      inputs: {
        ...def.inputs,
        x: new FloatProperty(),
        y: new FloatProperty(),
      },
    };
  }

  exec(ctx: CTX) {
    const curve1d = this.editableCurve(ctx);

    if (curve1d) {
      const { x, y } = this.getInputs();
      curve1d.generators.active.addFromMouse(x ?? 0, y ?? 0);
    }
  }
}

ToolOp.register(Curve1dBSplineAddOp);

/**
 * A curve gesture's one undo step: its exec loads the curve the gesture left, and its undo puts
 * back the curve the gesture found. `BSplineTransformOp` dispatches it on release (J99), when the
 * curve and every widget on it already show the result, so that first run fires no event.
 */
class Curve1dBSplineCommitOp<CTX extends ContextLike = ContextLike> extends Curve1dBSplineOpBase<
  {},
  {},
  CTX
> {
  static override tooldef() {
    return {
      ...super.tooldef(),
      toolpath: "curve1d.bspline_commit",
    };
  }

  /** The curve as the gesture found it, which the undo puts back. */
  before: Curve1DObject | undefined;
  /** The curve as the gesture left it. */
  result: Curve1DObject | undefined;
  /** Whether the curve already holds `result`, as it does at the gesture's release. */
  applied = false;

  undoPre(ctx: CTX) {
    if (this.before) {
      this._undo = this.before.copy();
    } else {
      super.undoPre(ctx);
    }
  }

  exec(ctx: CTX) {
    const curve1d = this.editableCurve(ctx);
    if (curve1d && this.result && !this.applied) {
      curve1d.load(this.result);
    }
  }

  execPost(ctx: CTX) {
    if (this.applied) {
      // the widgets already show the result, but a watcher of the path has not heard of it
      this.applied = false;
      notifyCurve(ctx, this.getInputs().dataPath);
      return;
    }
    super.execPost(ctx);
  }
}

ToolOp.register(Curve1dBSplineCommitOp);

/**
 * Moves the selected points of a curve by `off`. Its gesture is {@link BSplineTransformHandler},
 * which previews with this op and commits another.
 */
export class BSplineTransformOp<CTX extends ContextLike> extends ToolOp<
  {
    dataPath: StringProperty;
    off: Vec2Property;
    dpi: FloatProperty;
  },
  {},
  CTX
> {
  _undo: Curve1DPoint[] = [];

  static tooldef() {
    return {
      toolpath: "curve1d.transform_bspline",
      inputs: {
        dataPath: new StringProperty(),
        off     : new Vec2Property(),
        dpi     : new FloatProperty(1.0),
      },
      modal   : BSplineTransformHandler,
      // the drag only previews; its release commits one step, or none for a curve it left as it was
      undoflag: UndoFlags.NO_UNDO,
      outputs : {},
    };
  }

  static override canRun(ctx: ContextLike, toolop?: ToolOp): CanRunResult {
    return curveToolCanRun(ctx, toolop);
  }

  storePoints(ctx: CTX): Curve1DPoint[] {
    const curve1d = this.getCurve1d(ctx);

    if (curve1d) {
      const bspline = (curve1d.generators as { active: BSplineCurve }).active;
      return Array.from(bspline.points).map((p) => p.copy());
    }

    return [];
  }

  loadPoints(ctx: CTX, ps: Curve1DPoint[]) {
    const curve1d = this.getCurve1d(ctx);

    if (curve1d) {
      const bspline = (curve1d.generators as { active: BSplineCurve }).active;

      for (const p1 of bspline.points) {
        for (const p2 of ps) {
          if (p2.eid === p1.eid) {
            p1.co.load(p2.co);
            p1.rco.load(p2.rco);
            p1.sco.load(p2.sco);
          }
        }
      }

      bspline.parent!._fireEvent("transform", bspline);

      bspline.recalc = RecalcFlags.ALL;
      bspline.updateKnots();
      bspline.update();
      bspline.redraw();
    }
  }

  undoPre(ctx: CTX) {
    this._undo = this.storePoints(ctx);
  }

  undo(ctx: CTX) {
    this.loadPoints(ctx, this._undo);
  }

  getCurve1d(ctx: CTX): Curve1DObject | undefined {
    const { dataPath } = this.getInputs();

    let curve1d: Curve1DObject | undefined;
    try {
      curve1d = (
        ctx as { api: { getValue(ctx: unknown, path: unknown): Curve1DObject } }
      ).api.getValue(ctx, dataPath);
    } catch (error: unknown) {
      console.error((error as Error).stack);
      console.error((error as Error).message);
      console.error("Failed to lookup curve1d property at path ", dataPath);
      return;
    }

    return curve1d;
  }

  /** Moves the points from where the gesture found them, since `off` is measured from there. */
  override reexec(ctx: CTX) {
    const curve1d = this.getCurve1d(ctx);
    if (curve1d) {
      const bspline = (curve1d.generators as { active: BSplineCurve }).active;
      for (const p of bspline.points) {
        p.co.load(p.startco);
      }
      this.exec(ctx);
    }
  }

  exec(ctx: CTX) {
    // checked again here, since the drag runs exec at each move
    const curve1d = curveIsReadOnly(ctx, this.getInputs().dataPath)
      ? undefined
      : this.getCurve1d(ctx);
    if (!curve1d) {
      return;
    }

    const bspline = (curve1d.generators as { active: BSplineCurve }).active;
    const { off } = this.getInputs();

    const xRange = curve1d.xRange as Vector2;
    const yRange = curve1d.yRange as Vector2;

    for (const p of bspline.points) {
      if (p.flag & CurveFlags.SELECT) {
        p.co.add(off as Vector2);
        p.co[0] = Math.min(Math.max(p.co[0], xRange[0] as number), xRange[1] as number);
        p.co[1] = Math.min(Math.max(p.co[1], yRange[0] as number), yRange[1] as number);
      }
    }

    (bspline.parent as BSplineCurveParent)._fireEvent("transform", bspline);

    bspline.recalc = RecalcFlags.ALL;
    bspline.updateKnots();
    bspline.update();
    bspline.redraw();
  }
}

/** Drags the selected points of a curve, and commits the change as one step on release. */
export class BSplineTransformHandler<CTX extends ContextLike> extends ToolHandler<
  BSplineTransformOp<CTX>,
  CTX
> {
  /**
   * The curve as the gesture found it, before any point the press added: a cancel puts it back, and
   * a release that changed the curve commits from it. `start` takes it if the editor did not.
   */
  gestureStart: Curve1DObject | undefined;
  /** The curve object the gesture edits; a datapath that names another one ends the edits. */
  gestureCurve: Curve1DObject | undefined;
  /** Runs the commit op. An editor sets it, so that the commit follows the widget's toolUndo. */
  commit: ((ctx: CTX, op: ToolOp) => void) | undefined;
  /** Where the drag began, which the first move sets. */
  private dragStart: Vector2 | undefined;
  private moved = false;

  override start(ctx: CTX, how?: GestureStart) {
    super.start(ctx, how);

    const curve1d = this.op.getCurve1d(ctx);
    if (!curve1d) {
      console.log("Failed to get curve1d!");
      return;
    }
    this.gestureCurve = curve1d;

    const bspline = (curve1d.generators as { active: BSplineCurve }).active;
    for (const p of bspline.points) {
      p.startco.load(p.co);
    }
    this.gestureStart ??= curve1d.copy();
  }

  /** The curve the datapath names, while it is still the one the gesture started on. */
  private heldCurve(ctx: CTX): Curve1DObject | undefined {
    const curve1d = this.op.getCurve1d(ctx);
    return this.gestureCurve === undefined || curve1d === this.gestureCurve ? curve1d : undefined;
  }

  on_pointerdown(_e: PointerEvent) {
    this.end();
  }

  on_pointermove(e: { x: number; y: number }) {
    const mpos = new Vector2().loadXY(e.x, e.y);
    if (this.dragStart === undefined) {
      this.dragStart = mpos;
      return;
    }

    const { dpi } = this.op.getInputs();
    const off = mpos.sub(this.dragStart).mulScalar(dpi ?? 1.0);
    off[1] = -off[1];
    this.inputs.off.setValue(off);

    const curve1d = this.heldCurve(this.ctx!);
    if (curve1d) {
      this.moved = true;
      curve1d.generators.active.fastmode = true;
      this.apply();
    }
  }

  on_pointerup(_e: PointerEvent) {
    this.end();
  }

  /**
   * Ends the gesture. A cancel puts back the curve it found; a release that changed the curve
   * dispatches one `Curve1dBSplineCommitOp` from the curve it found to the one it left (J99).
   * If the datapath came to name another curve object meanwhile (New, Open, another brush), a
   * cancel puts back only the object the gesture edited, and a release commits nothing.
   */
  override end(cancelled = false) {
    const { ctx, commit, op, gestureStart: before } = this;
    const curve1d = ctx && this.heldCurve(ctx);
    const edited = this.gestureCurve ?? curve1d;
    this.gestureStart = this.gestureCurve = this.commit = undefined;

    // every way out of the drag ends its fast preview, Escape included (J93)
    if (edited) {
      edited.generators.active.fastmode = false;
    }
    if (ctx && cancelled && edited && before) {
      edited.load(before);
      edited._fireEvent("update", edited);
      notifyCurve(ctx, op.getInputs().dataPath);
    } else if (ctx && !cancelled && curve1d && before) {
      // an `apply` may still wait for the toolstack, and the commit reads the curve now
      if (this.moved) {
        void op.reexec(ctx);
      }
      if (!before.equals(curve1d)) {
        const step = new Curve1dBSplineCommitOp<CTX>();
        step.inputs.dataPath.setValue(op.getInputs().dataPath);
        step.before = before;
        step.result = curve1d.copy();
        step.applied = true;
        if (commit) {
          commit(ctx, step);
        } else {
          (ctx as unknown as CurveToolContext).api.execTool(ctx, step);
        }
      }
    }
    super.end(cancelled);
  }
}

ToolOp.register(BSplineTransformOp);
