import type { ToolOp } from "../toolsys/toolop";
import type { Vector2 } from "../util/vectormath";
import type { BSplineCurve } from "./curve1d_bspline";

// Shared by the B-spline curve and its tools; imported, never re-exported, so the barrel keeps
// only the names it had

export const SplineTemplates = {
  CONSTANT      : 0,
  LINEAR        : 1,
  SHARP         : 2,
  SQRT          : 3,
  SMOOTH        : 4,
  SMOOTHER      : 5,
  SHARPER       : 6,
  SPHERE        : 7,
  REVERSE_LINEAR: 8,
  GUASSIAN      : 9,
};

export const RecalcFlags = {
  BASIS: 1,
  FULL : 2,
  ALL  : 3,

  //private flag
  FULL_BASIS: 4,
} as const;

/** Interface for BSplineCurve's parent (Curve1D) with the methods it actually uses */
export interface BSplineCurveParent {
  redraw(): void;
  _on_change(): void;
  _fireEvent(type: string, data: unknown): void;
  _fire(type: string, data: unknown): void;
  xRange: Vector2;
  yRange: Vector2;
}

/** Interface for the Curve1D object as retrieved from the data path */
export interface Curve1DObject {
  copy(): Curve1DObject;
  load(b: Curve1DObject): void;
  equals(b: Curve1DObject): boolean;
  _fireEvent(type: string, data: unknown): void;
  generators: { active: BSplineCurve };
  xRange: Vector2;
  yRange: Vector2;
  [key: string]: unknown;
}

/** The part of a context the curve editor's tools are run through. */
export interface CurveToolContext {
  api: {
    execTool(ctx: unknown, tool: unknown, args?: Record<string, unknown>): unknown;
    createTool(ctx: unknown, path: string, args?: Record<string, unknown>): ToolOp;
    getValue(ctx: unknown, path: string): unknown;
    notifyChange?(path?: string): void;
  };
}
