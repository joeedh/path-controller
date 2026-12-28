"use strict";

/**
 *
 * A not-so-simple 1d bspline curve class.
 *
 * It's actually a 2d bspline curve class that
 * uses a root finding algorithm to find the value
 * along the x dimension.
 **/
import nstructjs from "../util/struct";
import config from "../config/config";

import * as util from "../util/util";
import { Vector2 } from "../util/vectormath";
import { IndexRange } from "../util/indexRange";
import type { StructReader } from "../util/nstructjs";
import { RecalcFlags, SplineTemplates, type BSplineCurveParent } from "./curve1d_bspline_shared";

export { SplineTemplates };

const templates = {
  [SplineTemplates.CONSTANT]: [
    [1, 1],
    [1, 1],
  ],
  [SplineTemplates.LINEAR]: [
    [0, 0],
    [1, 1],
  ],
  [SplineTemplates.SHARP]: [
    [0, 0],
    [0.9999, 0.0001],
    [1, 1],
  ],
  [SplineTemplates.SQRT]: [
    [0, 0],
    [0.05, 0.25],
    [0.15, 0.45],
    [0.33, 0.65],
    [1, 1],
  ],
  [SplineTemplates.SMOOTH]        : ["DEG", 3, [0, 0], [1.0 / 3.0, 0], [2.0 / 3.0, 1.0], [1, 1]],
  [SplineTemplates.SMOOTHER]      : ["DEG", 6, [0, 0], [1.0 / 2.25, 0], [2.0 / 3.0, 1.0], [1, 1]],
  [SplineTemplates.SHARPER]: [
    [0, 0],
    [0.3, 0.03],
    [0.7, 0.065],
    [0.9, 0.16],
    [1, 1],
  ],
  [SplineTemplates.SPHERE]: [
    [0, 0],
    [0.01953, 0.23438],
    [0.08203, 0.43359],
    [0.18359, 0.625],
    [0.35938, 0.81641],
    [0.625, 0.97656],
    [1, 1],
  ],
  [SplineTemplates.REVERSE_LINEAR]: [
    [0, 1],
    [1, 0],
  ],
  [SplineTemplates.GUASSIAN]: [
    "DEG",
    5,
    [0, 0],
    [0.17969, 0.007],
    [0.48958, 0.01172],
    [0.77995, 0.99609],
    [1, 1],
  ],
};

//is initialized below
export const SplineTemplateIcons: Record<string | number, HTMLImageElement> = {};

export function mySafeJSONStringify(obj: { toJSON(): Record<string, unknown> }): string {
  return JSON.stringify(obj.toJSON(), function (key) {
    let v = this[key];

    if (typeof v === "number") {
      if (v !== Math.floor(v)) {
        v = parseFloat(v.toFixed(5));
      }
    }

    return v;
  });
}

export function mySafeJSONParse(buf: string): unknown {
  return JSON.parse(buf, (_key, _val) => {});
}

const bin_cache: Record<string, number> = {};
const eval2_rets = util.cachering.fromConstructor(Vector2, 32);

/*
  I hate these stupid curve widgets.  This horrible one here works by
  root-finding the x axis on a two dimensional b-spline (which works
  surprisingly well).
*/

function bez3(a: number, b: number, c: number, t: number): number {
  const r1 = a + (b - a) * t;
  const r2 = b + (c - b) * t;

  return r1 + (r2 - r1) * t;
}

function bez4(a: number, b: number, c: number, d: number, t: number): number {
  const r1 = bez3(a, b, c, t);
  const r2 = bez3(b, c, d, t);

  return r1 + (r2 - r1) * t;
}

export function binomial(n: number, i: number): number {
  if (i > n) {
    throw new Error("Bad call to binomial(n, i), i was > than n");
  }

  if (i === 0 || i === n) {
    return 1;
  }

  const key = "" + n + "," + i;

  if (key in bin_cache) return bin_cache[key];

  const ret = binomial(n - 1, i - 1) + binomial(n - 1, i);
  bin_cache[key] = ret;

  return ret;
}

import { CurveFlags, TangentModes, CurveTypeData } from "./curve1d_base";
import { JSONAny } from "../controller";

/** Points array with highlight and active properties */
class CurvePointList extends Array<Curve1DPoint> {
  highlight: Curve1DPoint | undefined;
  active: Curve1DPoint | undefined;
}

export class Curve1DPoint {
  static STRUCT: string;

  co: Vector2;
  rco: Vector2;
  sco: Vector2;
  startco: Vector2;
  eid: number;
  flag: number;
  tangent: number;

  constructor(co?: Vector2 | number[]) {
    this.co = new Vector2(co);
    this.rco = new Vector2(co);
    this.sco = new Vector2(co);

    //for transform
    this.startco = new Vector2();
    this.eid = -1;
    this.flag = 0;

    this.tangent = TangentModes.SMOOTH;

    Object.seal(this);
  }

  get 0(): never {
    throw new Error("Curve1DPoint get 0");
  }

  get 1(): never {
    throw new Error("Curve1DPoint get 1");
  }

  /* Needed for file compatibility. */
  set 0(v: number) {
    this.co[0] = v;
  }

  set 1(v: number) {
    this.co[1] = v;
  }

  load(b: Curve1DPoint) {
    this.eid = b.eid;
    this.flag = b.flag;
    this.tangent = b.tangent;

    this.co.load(b.co);
    this.rco.load(b.rco);
    this.sco.load(b.sco);
    this.startco.load(b.startco);

    return this;
  }

  set deg(_v: unknown) {
    console.warn("old file data detected");
  }

  static fromJSON(obj: Record<string, unknown>) {
    const ret = new Curve1DPoint(obj as unknown as number[]);

    if ("0" in obj) {
      ret.co[0] = obj[0] as number;
      ret.co[1] = obj[1] as number;
    } else {
      ret.co.load(obj.co as Vector2);
    }

    if (obj.startco !== undefined) {
      ret.startco.load(obj.startco as Vector2);
    }
    ret.eid = obj.eid as number;
    ret.flag = obj.flag as number;
    ret.tangent = obj.tangent as number;

    if (obj.rco !== undefined) {
      ret.rco.load(obj.rco as Vector2);
    }

    return ret;
  }

  copy() {
    const ret = new Curve1DPoint(this.co);

    ret.tangent = this.tangent;
    ret.flag = this.flag;
    ret.eid = this.eid;

    ret.startco.load(this.startco);
    ret.rco.load(this.rco);
    ret.sco.load(this.sco);

    return ret;
  }

  toJSON() {
    return {
      co     : this.co,
      eid    : this.eid,
      flag   : this.flag,
      tangent: this.tangent,

      rco    : this.rco,
      startco: this.startco,
    };
  }

  loadSTRUCT(reader: StructReader<this>) {
    reader(this);

    this.sco.load(this.co);
    this.rco.load(this.co);

    splineCache.update(this);
  }
}
Curve1DPoint.STRUCT = `
Curve1DPoint {
  co      : vec2;
  rco     : vec2;
  sco     : vec2;
  startco : vec2;
  eid     : int;
  flag    : int;
  tangent : int;
}
`;
nstructjs.register(Curve1DPoint);

const _udigest = new util.HashDigest();

class BSplineCache {
  curves: BSplineCurve[];
  map: Map<number, BSplineCurve>;
  maxCurves: number;
  gen: number;

  constructor() {
    this.curves = [];
    this.map = new Map();
    this.maxCurves = 32;
    this.gen = 0;
  }

  limit() {
    if (this.curves.length <= this.maxCurves) {
      return;
    }

    this.curves.sort((a, b) => b.cache_w - a.cache_w);
    while (this.curves.length > this.maxCurves) {
      const curve = this.curves.pop()!;
      this.map.delete(curve.calcHashKey());
    }
  }

  has(curve: BSplineCurve) {
    const curve2 = this.map.get(curve.calcHashKey());
    return !!curve2?.equals(curve);
  }

  get(curve: BSplineCurve) {
    const key = curve.calcHashKey();
    curve._last_cache_key = key;

    let curve2 = this.map.get(key);
    if (curve2?.equals(curve)) {
      curve2.cache_w = this.gen++;
      return curve2;
    }

    curve2 = curve.copy();
    curve2._last_cache_key = key;

    curve2.updateKnots();
    curve2.regen_basis();
    curve2.regen_hermite();

    this.map.set(key, curve2);
    this.curves.push(curve2);

    curve2.cache_w = this.gen++;

    this.limit();

    return curve2;
  }

  _remove(key: number) {
    const curve = this.map.get(key);
    this.map.delete(key);
    if (curve) {
      this.curves.remove(curve);
    }
  }

  update(curve: BSplineCurve | Curve1DPoint) {
    if (curve instanceof Curve1DPoint) {
      return;
    }
    const key = curve._last_cache_key;

    if (this.map.has(key)) {
      this._remove(key);
      this.get(curve);
    }
  }
}

const splineCache = new BSplineCache();

let _idgen = 1;

export class BSplineCurve extends CurveTypeData<"BSplineCurve"> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
curve1d.BSplineCurve {
  points         : array(Curve1DPoint);
  highlightPoint : int | this.points.highlight ? this.points.highlight.eid : -1;
  deg            : int;
  eidgen         : IDGen;
  interpolating  : bool;
}
`
  );

  _bid: number;
  _degOffset: number;
  cache_w: number;
  _last_cache_key: number;
  declare parent: BSplineCurveParent | undefined;
  points: CurvePointList;
  length: number;
  interpolating: boolean;
  _ps: Curve1DPoint[];
  hermite: number[];
  deg: number;
  recalc: number;
  basis_tables: number[][];
  eidgen: util.IDGen;
  highlightPoint: number | undefined;

  constructor() {
    super();

    this._bid = _idgen++;

    this._degOffset = 0;
    this.cache_w = 0;
    this._last_cache_key = 0;

    this.fastmode = false;
    this.points = new CurvePointList();
    this.length = 0;
    this.interpolating = false;

    this._ps = [];
    this.hermite = [];

    this.deg = 6;
    this.recalc = RecalcFlags.ALL;
    this.basis_tables = [];
    this.eidgen = new util.IDGen();

    this.add(0, 0);
    this.add(1, 1);
  }

  static define() {
    return {
      uiname  : "B-Spline",
      name    : "bspline",
      typeName: "BSplineCurve",
    };
  }

  calcHashKey(digest: util.HashDigest = _udigest.reset()) {
    const d = digest;

    super.calcHashKey(d);

    d.add(this.deg);
    d.add(this.interpolating);
    d.add(this.points.length);

    for (const p of this.points) {
      const x = ~~(p.co[0] * 1024);
      const y = ~~(p.co[1] * 1024);

      d.add(x);
      d.add(y);
      d.add(p.tangent); //is an enum
    }

    return d.get();
  }

  copyTo(b: BSplineCurve) {
    b.deg = this.deg;
    b.interpolating = this.interpolating;
    b.fastmode = this.fastmode;

    for (const p of this.points) {
      const p2 = p.copy();

      b.points.push(p2);
    }

    return b;
  }

  copy() {
    const curve = new BSplineCurve();
    this.copyTo(curve);
    return curve;
  }

  equals(b: CurveTypeData) {
    if (b.type !== this.type) {
      return false;
    }

    const b2 = b as BSplineCurve;

    let bad = this.points.length !== b2.points.length;

    bad = bad || this.deg !== b2.deg;
    bad = bad || this.interpolating !== b2.interpolating;

    if (bad) {
      return false;
    }

    for (let i = 0; i < this.points.length; i++) {
      const p1 = this.points[i];
      const p2 = b2.points[i];

      if (p1.co.vectorDistance(p2.co) > 0.00001) {
        return false;
      }

      if (p1.tangent !== p2.tangent) {
        return false;
      }
    }

    return true;
  }

  remove(p: Curve1DPoint) {
    const ret = this.points.remove(p);
    this.length = this.points.length;

    return ret;
  }

  add(x: number, y: number, no_update = false) {
    const p = new Curve1DPoint();
    this.recalc = RecalcFlags.ALL;

    p.eid = this.eidgen.next();

    p.co.loadXY(x, y);
    p.sco.load(p.co);
    p.rco.load(p.co);

    this.points.push(p);
    if (!no_update) {
      this.update();
    }

    this.length = this.points.length;

    return p;
  }

  update() {
    super.update();
  }

  _sortPoints() {
    if (!this.interpolating) {
      for (let i = 0; i < this.points.length; i++) {
        this.points[i].rco.load(this.points[i].co);
      }
    }

    this.points.sort(function (a, b) {
      return a.co[0] - b.co[0];
    });

    return this;
  }

  updateKnots(recalc = true, points: Curve1DPoint[] = this.points) {
    if (recalc) {
      this.recalc = RecalcFlags.ALL;
    }

    this._sortPoints();

    this._ps = [];
    if (points.length < 2) {
      return;
    }

    const degExtra = this.deg;
    this._degOffset = -this.deg;

    for (let i = 0; i < points.length - 1; i++) {
      this._ps.push(points[i]);
    }

    if (degExtra) {
      const last = points.length - 1;
      for (let i = 0; i < degExtra; i++) {
        const p = points[last].copy();
        this._ps.push(p);
      }
    }

    if (!this.interpolating) {
      for (let i = 0; i < this._ps.length; i++) {
        this._ps[i].rco.load(this._ps[i].co);
      }
    }

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const x = p.co[0];
      const y = p.co[1]; //this.evaluate(x);

      p.sco[0] = x;
      p.sco[1] = y;
    }
  }

  toJSON() {
    this._sortPoints();

    let ret = super.toJSON();

    ret = Object.assign(ret, {
      points       : this.points.map((p) => p.toJSON()),
      deg          : this.deg,
      interpolating: this.interpolating,
      eidgen       : this.eidgen.toJSON(),
    });

    return ret;
  }

  loadJSON(obj: Record<string, unknown>) {
    super.loadJSON(obj);

    this.interpolating = obj.interpolating as boolean;
    this.deg = obj.deg as number;

    this.length = 0;
    this.points = [] as unknown as CurvePointList;
    this._ps = [];

    if (obj.range) {
      /* Will be version patched later in `curve1d.ts:#patchRange()`. */
      const range = obj.range as number[][];
      (this as any).range = [new Vector2(range[0]), new Vector2(range[1])];
    }

    this.points.highlight = undefined;
    this.eidgen = util.IDGen.fromJSON(obj.eidgen as { cur?: number; _cur?: number });
    this.recalc = RecalcFlags.ALL;

    const points = obj.points as JSONAny;
    for (let i = 0; i < points.length; i++) {
      this.points.push(Curve1DPoint.fromJSON(points[i]));
    }

    this.updateKnots();
    this.redraw();

    return this;
  }

  basis(t: number, i: number) {
    if (this.recalc & RecalcFlags.FULL_BASIS) {
      return this._basis(t, i);
    }

    if (this.recalc & RecalcFlags.BASIS) {
      this.regen_basis();
      this.recalc &= ~RecalcFlags.BASIS;
    }

    i = Math.min(Math.max(i, 0), this._ps.length - 1);
    t = Math.min(Math.max(t, 0.0), 1.0) * 0.999999999;

    const table = this.basis_tables[i];

    let s = t * (table.length / 4) * 0.99999;

    let j = ~~s;
    s -= j;

    j *= 4;

    //return table[j] + (table[j + 3] - table[j])*s; //linear
    return bez4(table[j], table[j + 1], table[j + 2], table[j + 3], s); //cubic
  }

  reset(empty = false) {
    this.length = 0;
    this.points = [] as unknown as CurvePointList;
    this._ps = [];

    if (!empty) {
      this.add(0, 0, true);
      this.add(1, 1, true);
    }

    this.recalc = 1;
    this.updateKnots();
    this.update();
    this.redraw();

    return this;
  }

  regen_hermite(steps?: number) {
    if (splineCache.has(this)) {
      this.hermite = splineCache.get(this).hermite;
      return;
    }

    if (steps === undefined) {
      steps = this.fastmode ? 120 : 340;
    }

    if (this.interpolating) {
      steps *= 2;
    }

    this.hermite = new Array(steps);
    const table = this.hermite;

    const eps = 0.00001;
    const dt = (1.0 - eps * 4.001) / (steps - 1);
    let t = eps * 4;
    let lastdv1: number = 0;
    let lastf3: number = 0;

    for (let j = 0; j < steps; j++, t += dt) {
      const f2 = this._evaluate(t - eps);
      const f3 = this._evaluate(t);
      const f4 = this._evaluate(t + eps);

      let dv1 = (f4 - f2) / (eps * 2);
      dv1 /= steps;

      if (j > 0) {
        const j2 = j - 1;

        table[j2 * 4] = lastf3;
        table[j2 * 4 + 1] = lastf3 + lastdv1 / 3.0;
        table[j2 * 4 + 2] = f3 - dv1 / 3.0;
        table[j2 * 4 + 3] = f3;
      }

      lastdv1 = dv1;
      lastf3 = f3;
    }
  }

  solve_interpolating() {
    //this.recalc |= RecalcFlags.FULL_BASIS;

    for (const p of this._ps) {
      p.rco.load(p.co);
    }

    this._evaluate2(0.5);

    const error1 = (p: Curve1DPoint) => {
      //return p.vectorDistance(this._evaluate2(p.co[0]));
      return this._evaluate(p.co[0]) - p.co[1];
    };

    const error = (p: Curve1DPoint) => {
      return error1(p);

      /*
      let err = 0.0;
      for (let p of this.points) {
        //err += error1(p)**2;
        err += Math.abs(error1(p));
      }

      //return Math.sqrt(err);
      return err;
      //*/
    };

    let err;
    const g = new Vector2();

    for (let step = 0; step < 25; step++) {
      err = 0.0;

      for (const p of this._ps) {
        let r1 = error(p);
        const df = 0.000001;

        err += Math.abs(r1);

        if (p === this._ps[this._ps.length - 1]) {
          continue;
        }

        g.zero();

        for (const i of IndexRange(2)) {
          const idx = i as 0 | 1;
          const orig = p.rco[idx];
          p.rco[idx] += df;
          const r2 = error(p);
          p.rco[idx] = orig;

          g[idx] = (r2 - r1) / df;
        }

        const totgs = g.dot(g);

        if (totgs < 0.00000001) {
          continue;
        }

        r1 /= totgs;
        const k = 0.5;

        p.rco[0] += -r1 * g[0] * k;
        p.rco[1] += -r1 * g[1] * k;
      }

      const th = this.fastmode ? 0.001 : 0.00005;
      if (err < th) {
        break;
      }
    }

    //this.recalc &= ~RecalcFlags.FULL_BASIS;
  }

  regen_basis() {
    if (splineCache.has(this)) {
      this.basis_tables = splineCache.get(this).basis_tables;
      return;
    }

    //let steps = this.fastmode && !this.interpolating ? 64 : 128;
    let steps = this.fastmode ? 64 : 128;

    if (this.interpolating) {
      steps *= 2;
    }

    this.basis_tables = new Array(this._ps.length);

    for (let i = 0; i < this._ps.length; i++) {
      const table: number[] = (this.basis_tables[i] = new Array((steps - 1) * 4));

      const eps = 0.00001;
      const dt = (1.0 - eps * 8) / (steps - 1);
      let t = eps * 4;
      let lastdv1 = 0.0;
      let lastf3 = 0.0;

      for (let j = 0; j < steps; j++, t += dt) {
        const f3 = this._basis(t, i);
        let dv1;

        if (0) {
          //let f1 = this._basis(t - eps*2, i);
          const f2 = this._basis(t - eps, i);
          const f4 = this._basis(t + eps, i);
          //let f5 = this._basis(t + eps*2, i);

          dv1 = (f4 - f2) / (eps * 2);
        } else {
          dv1 = this._dbasis(t, i);
        }

        if (isNaN(dv1)) {
          console.log("NaN!");
          debugger;
          dv1 = this._dbasis(t, i);
        }
        //dv1 = 0.0;

        //dv1 = 0.0;
        dv1 /= steps;

        if (j > 0) {
          const j2 = j - 1;

          table[j2 * 4] = lastf3;
          table[j2 * 4 + 1] = lastf3 + lastdv1 / 3.0;
          table[j2 * 4 + 2] = f3 - dv1 / 3.0;
          table[j2 * 4 + 3] = f3;
        }

        lastdv1 = dv1;
        lastf3 = f3;
      }
    }
  }

  _dbasis(t: number, i: number) {
    const len = this._ps.length;
    const ps = this._ps;

    function safe_inv(n: number) {
      return n === 0 ? 0 : 1.0 / n;
    }

    /*
    on factor;

    operator bas;

    a := (s - ki) / (knn - ki);
    b := (knn1 - s) / (knn1 - kn);

    f := a*bas(s, j, n-1) + b*bas(s, j+1, n-1);
    df(f, s);
    */

    function bas(s: number, i: number, n: number): number {
      const kn = Math.min(Math.max(i + 1, 0), len - 1);
      const knn = Math.min(Math.max(i + n, 0), len - 1);
      const knn1 = Math.min(Math.max(i + n + 1, 0), len - 1);
      const ki = Math.min(Math.max(i, 0), len - 1);

      if (n === 0) {
        return s >= ps[ki].rco[0] && s < ps[kn].rco[0] ? 1 : 0;
      } else {
        const a = (s - ps[ki].rco[0]) * safe_inv(ps[knn].rco[0] - ps[ki].rco[0] + 0.0001);
        const b = (ps[knn1].rco[0] - s) * safe_inv(ps[knn1].rco[0] - ps[kn].rco[0] + 0.0001);

        return a * bas(s, i, n - 1) + b * bas(s, i + 1, n - 1);
      }
    }

    function dbas(s: number, j: number, n: number): number {
      const kn_i = Math.min(Math.max(j + 1, 0), len - 1);
      const knn_i = Math.min(Math.max(j + n, 0), len - 1);
      const knn1_i = Math.min(Math.max(j + n + 1, 0), len - 1);
      const ki_i = Math.min(Math.max(j, 0), len - 1);

      const kn = ps[kn_i].rco[0];
      const knn = ps[knn_i].rco[0];
      const knn1 = ps[knn1_i].rco[0];
      const ki = ps[ki_i].rco[0];

      if (n === 0) {
        return 0;
        //return s >= ki && s < kn ? 1 : 0;
      } else {
        const div = (ki - knn) * (kn - knn1);

        if (div === 0.0) {
          return 0.0;
        }

        return (
          (((ki - s) * dbas(s, j, n - 1) - bas(s, j, n - 1)) * (kn - knn1) -
            ((knn1 - s) * dbas(s, j + 1, n - 1) - bas(s, j + 1, n - 1)) * (ki - knn)) /
          div
        );
      }
    }

    const deg = this.deg;
    return dbas(t, i + this._degOffset, deg);
  }

  _basis(t: number, i: number) {
    const len = this._ps.length;
    const ps = this._ps;

    function safe_inv(n: number) {
      return n === 0 ? 0 : 1.0 / n;
    }

    function bas(s: number, i: number, n: number): number {
      const kn = Math.min(Math.max(i + 1, 0), len - 1);
      const knn = Math.min(Math.max(i + n, 0), len - 1);
      const knn1 = Math.min(Math.max(i + n + 1, 0), len - 1);
      const ki = Math.min(Math.max(i, 0), len - 1);

      if (n === 0) {
        return s >= ps[ki].rco[0] && s < ps[kn].rco[0] ? 1 : 0;
      } else {
        const a = (s - ps[ki].rco[0]) * safe_inv(ps[knn].rco[0] - ps[ki].rco[0] + 0.0001);
        const b = (ps[knn1].rco[0] - s) * safe_inv(ps[knn1].rco[0] - ps[kn].rco[0] + 0.0001);

        return a * bas(s, i, n - 1) + b * bas(s, i + 1, n - 1);
      }
    }

    const deg = this.deg;

    const b = bas(t, i + this._degOffset, deg);

    return b;
  }

  evaluate(t: number) {
    if (this.points.length === 0) {
      return 0.0;
    }

    const a = this.points[0].rco;
    const b = this.points[this.points.length - 1].rco;

    if (t < a[0]) return a[1];
    if (t > b[0]) return b[1];

    if (this.points.length === 2) {
      // both points at one x: a step, with no range to divide by
      if (a[0] === b[0]) return b[1];

      t = (t - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }

    if (this.recalc) {
      this.regen_basis();

      if (this.interpolating) {
        this.solve_interpolating();
      }

      this.regen_hermite();
      this.recalc = 0;
    }

    t *= 0.999999;

    const table = this.hermite;
    let s = t * (table.length / 4);

    let i = Math.floor(s);
    s -= i;

    i *= 4;

    return table[i] + (table[i + 3] - table[i]) * s;
  }

  /* Root find t on the x axis of the curve.  This
   * is more intuitive for the user.
   */
  _evaluate(t: number) {
    const start_t = t;

    if (this.points.length === 0) {
      return 0;
    }

    const xmin = this.points[0].rco[0];
    const xmax = this.points[this.points.length - 1].rco[0];

    const steps = this.fastmode ? 16 : 32;
    let s = xmin;
    const ds = (xmax - xmin) / (steps - 1);

    let miny = 0;
    let mins = s;
    let mindx: number | undefined;

    for (let i = 0; i < steps; i++, s += ds) {
      const p = this._evaluate2(s);

      const dx = Math.abs(p[0] - start_t);
      if (mindx === undefined || dx < mindx) {
        mindx = dx;
        miny = p[1];
        mins = s;
      }
    }

    let start = mins - ds;
    let end = mins + ds;
    s = mins;

    for (let i = 0; i < 16; i++) {
      const p = this._evaluate2(s);

      if (p[0] > start_t) {
        end = s;
      } else {
        start = s;
      }

      s = (start + end) * 0.5;
      miny = p[1];
    }

    if (miny === undefined) {
      miny = 0;
    }
    return miny;

    /* newton-raphson
    //t = mins;
    t = s;

    for (let i = 0; i < 2; i++) {
      let df = 0.0001;
      let ret1 = this._evaluate2(t < 0.5 ? t : t - df);
      let ret2 = this._evaluate2(t < 0.5 ? t + df : t);

      let f1 = Math.abs(ret1[0] - start_t);
      let f2 = Math.abs(ret2[0] - start_t);
      let g = (f2 - f1)/df;

      if (f1 === f2) break;

      //if (f1 < 0.0005) break;

      if (f1 === 0.0 || g === 0.0)
        return this._evaluate2(t)[1];

      let fac = -(f1/g)*0.5;
      if (fac === 0.0) {
        fac = 0.01;
      } else if (Math.abs(fac) > 0.1) {
        fac = 0.1*Math.sign(fac);
      }

      t += fac;
      let eps = 0.00001;
      t = Math.min(Math.max(t, eps), 1.0 - eps);
    }

    return this._evaluate2(t)[1];
    */
  }

  _evaluate2(t: number) {
    const ret = eval2_rets.next();

    t *= 0.9999999;

    let sumx = 0;
    let sumy = 0;

    let totbasis = 0;

    for (let i = 0; i < this._ps.length; i++) {
      const p = this._ps[i].rco;
      const b = this.basis(t, i);

      sumx += b * p[0];
      sumy += b * p[1];

      totbasis += b;
    }

    if (totbasis !== 0.0) {
      sumx /= totbasis;
      sumy /= totbasis;
    }

    ret[0] = sumx;
    ret[1] = sumy;

    return ret;
  }

  loadTemplate(templ: number | undefined) {
    if (templ === undefined || !templates[templ as keyof typeof templates]) {
      console.warn("Unknown bspline template", templ);
      return;
    }

    const tdata = templates[templ as keyof typeof templates];

    this.reset(true);
    this.deg = 3.0;

    for (let i = 0; i < tdata.length; i++) {
      const p = tdata[i];

      if (p === "DEG") {
        this.deg = tdata[i + 1] as number;
        i++;
        continue;
      }

      const pt = p as number[];
      this.add(pt[0], pt[1], true);
    }

    this.recalc = 1;
    this.updateKnots();
    this.update();
    this.redraw();

    if (this.parent) {
      this.parent._fireEvent("update", this.parent);
    }
  }

  /** Recomputes the knots, the basis and the cached curve after a change of degree or interpolation. */
  fullUpdate() {
    this.updateKnots();
    this.update();
    this.regen_basis();
    this.recalc = RecalcFlags.ALL;
    this.redraw();
  }

  /** Deletes the point whose id is `eid`, or every selected point when `eid` is undefined. */
  deletePoint(eid?: number) {
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i];

      if (eid === undefined ? p.flag & CurveFlags.SELECT : p.eid === eid) {
        this.points.remove(p);
        i--;
      }
    }

    this.updateKnots();
    this.update();
    this.regen_basis();
    this.recalc = RecalcFlags.ALL;
    this.redraw();
  }

  load(b: BSplineCurve) {
    if (this === b) {
      return;
    }

    this.recalc = RecalcFlags.ALL;

    this.length = b.points.length;
    this.points.length = 0;
    this.eidgen = b.eidgen.copy();

    this.deg = b.deg;
    this.interpolating = b.interpolating;

    for (const p of b.points) {
      const p2 = new Curve1DPoint();
      p2.load(p);

      if (p === b.points.highlight) {
        this.points.highlight = p2;
      }

      this.points.push(p2);
    }

    this.updateKnots();
    this.update();
    this.redraw();

    return this;
  }

  addFromMouse(x: number, y: number) {
    const p = this.add(x, y);
    p.startco.load(p.co);

    for (const p2 of this.points) {
      p2.flag &= ~CurveFlags.SELECT;
    }
    p.flag |= CurveFlags.SELECT;

    this.updateKnots();
    this.update();
    this.redraw();
  }

  loadSTRUCT(reader: StructReader<this>) {
    reader(this);
    super.loadSTRUCT(reader);

    if (this.highlightPoint !== undefined && this.highlightPoint >= 0) {
      for (const p of this.points) {
        if (p.eid === this.highlightPoint) {
          this.points.highlight = p;
        }
      }

      this.highlightPoint = undefined;
    }

    this.updateKnots();
    this.recalc = RecalcFlags.ALL;
  }
}

CurveTypeData.register(BSplineCurve);

function makeSplineTemplateIcons(size: number = 64) {
  if (typeof document === "undefined") {
    /* inside a web worker? */
    return;
  }
  const dpi = devicePixelRatio;
  size = ~~(size * dpi);

  for (const k in SplineTemplates) {
    const curve = new BSplineCurve();
    curve.loadTemplate(SplineTemplates[k as keyof typeof SplineTemplates]);

    curve.fastmode = true;

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;

    const g = canvas.getContext("2d")!;
    const steps = 64;

    curve.update();

    const scale = 0.5;

    g.translate(-0.5, -0.5);
    g.scale(size * scale, size * scale);
    g.translate(0.5, 0.5);

    //margin
    const m = 0.0;

    const tent = (f: number) => 1.0 - Math.abs(Math.fract(f) - 0.5) * 2.0;

    for (let i = 0; i < steps; i++) {
      let s = i / (steps - 1);
      let f = 1.0 - curve.evaluate(tent(s));

      s = s * (1.0 - m * 2.0) + m;
      f = f * (1.0 - m * 2.0) + m;

      //s += 0.5;
      //f += 0.5;

      if (i === 0) {
        g.moveTo(s, f);
      } else {
        g.lineTo(s, f);
      }
    }

    const ls = 7.0;

    g.lineCap = "round";
    g.strokeStyle = "black";
    g.lineWidth = (ls * 3 * dpi) / (size * scale);
    g.stroke();

    g.strokeStyle = "white";
    g.lineWidth = (ls * dpi) / (size * scale);
    g.stroke();

    const url = canvas.toDataURL();
    const img = document.createElement("img");
    img.src = url;

    SplineTemplateIcons[k] = img;
    SplineTemplateIcons[SplineTemplates[k as keyof typeof SplineTemplates]] = img;
  }
}

let splineTemplatesLoaded = false;

export function initSplineTemplates() {
  if (splineTemplatesLoaded) {
    return;
  }

  splineTemplatesLoaded = true;

  for (const k in SplineTemplates) {
    const curve = new BSplineCurve();
    curve.loadTemplate(SplineTemplates[k as keyof typeof SplineTemplates]);
    splineCache.get(curve);
  }

  makeSplineTemplateIcons();
  console.log("Loaded 1d spline templates");
}

// Disabled (see "get tests working"): running this at module load broke tests.
const ENABLE_SPLINE_TEMPLATE_AUTOLOAD = false;

//don't run in nodejs
if (ENABLE_SPLINE_TEMPLATE_AUTOLOAD && !util.insideNodeJS()) {
  //delay to ensure config is fully loaded
  window.setTimeout(() => {
    if (config.autoLoadSplineTemplates) {
      initSplineTemplates();
    }
  }, 0);
}
