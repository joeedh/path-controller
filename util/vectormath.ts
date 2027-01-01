import nstructjs from "./struct";
import type { StructReader } from "./nstructjs";
import * as util from "./util";

const DOT_NORM_SNAP_LIMIT = 0.00000000001;
const FLT_EPSILON = 2.22e-16;

export type VectorLike<LEN extends 0 | 1 | 2 | 3 | 4> = {
  //[P: number]: never;
  0: LEN extends 1 | 2 | 3 | 4 ? number : never;
  1?: LEN extends 2 | 3 | 4 ? number : never;
  2?: LEN extends 3 | 4 ? number : never;
  3?: LEN extends 4 ? number : never;
  length: number;
};

export declare interface IOpenNumVector {
  [k: number]: number;
  length: number;
}

type indexUnions = { 0: never; 1: 0; 2: 0 | 1; 3: 0 | 1 | 2; 4: 0 | 1 | 2 | 3 };

export type INumVectorLimited<LEN extends 0 | 1 | 2 | 3 | 4> = {
  //[P: number]: never;
  0: LEN extends 1 | 2 | 3 | 4 ? number : never;
  1?: LEN extends 2 | 3 | 4 ? number : never;
  2?: LEN extends 3 | 4 ? number : never;
  3?: LEN extends 4 ? number : never;
  length: number;
};

declare type INumVector =
  IOpenNumVector | INumVectorLimited<2> | INumVectorLimited<3> | INumVectorLimited<4>;

export type IndexUnion<L extends 0 | 1 | 2 | 3 | 4> = indexUnions[L];

//type indexUnions = { 2: 0 | 1, 3: 0 | 1 | 2, 4: 0 | 1 | 2 | 3 };

export type Number1 = 0;
export type Number2 = 0 | 1;
export type Number3 = 0 | 1 | 2;
export type Number4 = 0 | 1 | 2 | 3;
export type Number5 = 0 | 1 | 2 | 3 | 4;

type numlits = { 1: 1; 2: 2 | 3 | 4; 3: 3 | 4; 4: 4 };
export type NumLitHigher<L extends 1 | 2 | 3 | 4> = numlits[L];

type helper1 = [never, never, 0 | 1, 0 | 1 | 2, 0 | 1 | 2 | 3];
type IBaseBase<LEN extends 2 | 3 | 4> = {
  [k in 0 | 1 | 2 | 3 as k extends helper1[LEN] ? k : never]: number;
} & {
  [k in 0 | 1 | 2 | 3 as k extends helper1[LEN] ? never : k]?: number;
};

/**
 * By design vectors do not have a simple index signature.
 * Instead, indices up to LEN type to number, while indices above
 * LEN type to number | undefined.
 *
 * This is to prevent mixing of incompatible vectors.
 *
 * This can create problems with iteration, for example:
 *
 * ```ts
 * let v = new Vector3()
 * for (let i=0; i<3; i++) {
 *   // will not work
 *   v[i] = i
 *   // will work
 *   v[i] = i as Number3
 * }
 *
 * //alternative with IndexRange:
 * for (const i of IndexRange(3)) {
 *   v[i] = i
 * }
 * ```
 */
export type IBaseVector<LEN extends 2 | 3 | 4> = IBaseBase<LEN> & {
  length: number;

  // for indices above LEN, type to number | undefined
  [k: number]: number | undefined;

  [Symbol.iterator](): Iterator<number>;
  slice(start?: number, end?: number): number[];

  sinterp(b: IBaseVector<LEN>, t: number): IBaseVector<LEN>;

  perpSwap(axis1?: number, axis2?: number, sign?: number): IBaseVector<LEN>;

  //all math operates in-place, no new objects
  load(b: IBaseVector<LEN> | INumVector): IBaseVector<LEN>;

  loadXY(x: number, y: number): IBaseVector<LEN>;

  copy(): IBaseVector<LEN>;

  add(b: IBaseVector<LEN>): IBaseVector<LEN>;
  sub(b: IBaseVector<LEN>): IBaseVector<LEN>;
  mul(b: IBaseVector<LEN>): IBaseVector<LEN>;
  div(b: IBaseVector<LEN>): IBaseVector<LEN>;
  addScalar(b: number): IBaseVector<LEN>;
  subScalar(b: number): IBaseVector<LEN>;
  mulScalar(b: number): IBaseVector<LEN>;
  divScalar(b: number): IBaseVector<LEN>;
  minScalar(b: number): IBaseVector<LEN>;
  maxScalar(b: number): IBaseVector<LEN>;
  min(b: IBaseVector<LEN>): IBaseVector<LEN>;
  max(b: IBaseVector<LEN>): IBaseVector<LEN>;
  floor(): IBaseVector<LEN>;
  fract(): IBaseVector<LEN>;
  ceil(): IBaseVector<LEN>;
  abs(): IBaseVector<LEN>;
  dot(b: IBaseVector<LEN>): number;
  normalizedDot(b: IBaseVector<3>): number;
  normalize(): IBaseVector<LEN>;
  vectorLength(): number;
  vectorLengthSqr(): number;
  vectorDistance(b: IBaseVector<LEN>): number;
  vectorDistanceSqr(b: IBaseVector<LEN>): number;
  multVecMatrix(mat: Matrix4): void;
  interp(b: IBaseVector<LEN>, fac: number): IBaseVector<LEN>;
  addFac(b: IBaseVector<LEN>, fac: number): IBaseVector<LEN>;
  rot2d(th: number, axis?: number | undefined): IBaseVector<LEN>;
  zero(): IBaseVector<LEN>;
  negate(): IBaseVector<LEN>;
  swapAxes(axis1: number, axis2: number): IBaseVector<LEN>;
};

/** @deprecated use IBaseVector directly */
export type VectorLikeOrHigher<LEN extends 2 | 3 | 4> = IBaseVector<LEN>;
/** @deprecated use IBaseVector directly */
export type IVectorOrHigher<LEN extends 2 | 3 | 4> = VectorLikeOrHigher<LEN>;

export type IQuat = IBaseVector<4> & {
  axisAngleToQuat(axis: IBaseVector<3>, angle: number): IQuat;
  toMatrix(output?: Matrix4): Matrix4;
};

export interface IVector2 extends IBaseVector<2> {
  load2(b: IBaseVector<2> | number[]): this;
}

export interface IVector3 extends IBaseVector<3> {
  loadXYZ(x: number, y: number, z: number): this;

  cross(b: IBaseVector<3>): this;
  load2(b: IBaseVector<2> | number[]): this;
  load3(b: IBaseVector<3> | number[]): this;
}

export interface IVector4 extends IBaseVector<4> {
  loadXYZ(x: number, y: number, z: number): this;
  loadXYZW(x: number, y: number, z: number, w: number): this;

  load2(b: IBaseVector<2> | number[]): this;
  load3(b: IBaseVector<3> | number[]): this;
  load4(b: IBaseVector<4> | number[]): this;

  cross(b: IBaseVector<4>): this;
}

export declare interface IVectorConstructor<Type, LEN extends 2 | 3 | 4 = 3> {
  new (value?: number[] | Type | IBaseVector<LEN>): Type;

  /** |(a - center)| dot |(b - center)| */
  normalizedDot3(a: IBaseVector<LEN>, center: IBaseVector<LEN>, b: IBaseVector<LEN>): number;

  /** |(b - a)| dot |(d - c)| */
  normalizedDot4(
    a: IBaseVector<LEN>,
    b: IBaseVector<LEN>,
    c: IBaseVector<LEN>,
    d: IBaseVector<LEN>
  ): number;

  structName?: string;
  STRUCT?: string;
}

const M_SQRT2 = Math.SQRT2;

function createVector2(parent: typeof Array | typeof Float32Array, structName?: string) {
  return class Vector2 extends parent {
    [k: number]: number | undefined;

    0: number;
    1: number;
    // this is set by the parent class
    declare length: number;

    //phantom type helper
    declare LEN: 2;

    [Symbol.iterator] = parent.prototype[Symbol.iterator];
    slice = parent.prototype.slice as (start?: number, end?: number) => number[];

    static structName = structName;
    static STRUCT =
      structName !== undefined
        ? nstructjs.inlineRegister(
            this,
            `
    ${structName} {
      0: double;
      1: double;
    }`
          )
        : undefined;

    static normalizedDot4(
      v1: IBaseVector<2>,
      v2: IBaseVector<2>,
      v3: IBaseVector<2>,
      v4: IBaseVector<2>
    ) {
      let dx1 = v2[0] - v1[0];
      let dy1 = v2[1] - v1[1];
      let dx2 = v4[0] - v3[0];
      let dy2 = v4[1] - v3[1];
      // normalize
      let l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
      let l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);

      // normalize
      l1 = l1 > 0.0000001 ? 1.0 / l1 : 0.0;
      l2 = l2 > 0.0000001 ? 1.0 / l2 : 0.0;
      dx1 *= l1;
      dy1 *= l1;
      dx2 *= l2;
      dy2 *= l2;

      return dx1 * dx2 + dy1 * dy2;
    }

    static normalizedDot3(v1: IBaseVector<2>, center: IBaseVector<2>, v2: IBaseVector<2>) {
      let dx1 = v1[0] - center[0];
      let dy1 = v1[1] - center[1];
      let dx2 = v2[0] - center[0];
      let dy2 = v2[1] - center[1];

      // normalize
      let l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
      let l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);

      // normalize
      l1 = l1 > 0.0000001 ? 1.0 / l1 : 0.0;
      l2 = l2 > 0.0000001 ? 1.0 / l2 : 0.0;
      dx1 *= l1;
      dy1 *= l1;
      dx2 *= l2;
      dy2 *= l2;

      return dx1 * dx2 + dy1 * dy2;
    }

    constructor(existing?: number[] | IBaseVector<2>) {
      super(2);
      if (existing !== undefined) {
        this[0] = existing[0] ?? 0.0;
        this[1] = existing[1] ?? 0.0;
      } else {
        this[0] = 0;
        this[1] = 0;
      }
    }

    load(existing: number[] | IBaseVector<2>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      return this;
    }

    // load2/3/4 methods

    load2(existing: number[] | IBaseVector<2>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      return this;
    }

    normalizedDot(b: IBaseVector<2>): number {
      const l = this.vectorLength() * b.vectorLength();
      return l > 0.00000001 ? this.dot(b) / l : 0.0;
    }
    equals(b: IBaseVector<2>) {
      return this[0] === b[0] && this[1] === b[1];
    }

    zero() {
      this[0] = 0.0;
      this[1] = 0.0;
      return this;
    }

    negate() {
      this[0] = -this[0];
      this[1] = -this[1];
      return this;
    }

    combine(b: IBaseVector<2>, u: number, v: number) {
      this[0] = this[0] * u + b[0] * v;
      this[1] = this[1] * u + b[1] * v;
      return this;
    }

    interp(b: IBaseVector<2>, t: number) {
      this[0] = this[0] + (b[0] - this[0]) * t;
      this[1] = this[1] + (b[1] - this[1]) * t;
      return this;
    }

    add(b: IBaseVector<2>) {
      this[0] = this[0] + b[0];
      this[1] = this[1] + b[1];
      return this;
    }

    addFac(b: IBaseVector<2>, f: number) {
      this[0] = this[0] + b[0] * f;
      this[1] = this[1] + b[1] * f;
      return this;
    }

    fract() {
      this[0] = Math.fract(this[0]);
      this[1] = Math.fract(this[1]);
      return this;
    }

    sub(b: IBaseVector<2>) {
      this[0] = this[0] - b[0];
      this[1] = this[1] - b[1];
      return this;
    }

    mul(b: IBaseVector<2>) {
      this[0] = this[0] * b[0];
      this[1] = this[1] * b[1];
      return this;
    }

    div(b: IBaseVector<2>) {
      this[0] = this[0] / b[0];
      this[1] = this[1] / b[1];
      return this;
    }

    mulScalar(b: number) {
      this[0] = this[0] * b;
      this[1] = this[1] * b;
      return this;
    }

    divScalar(b: number) {
      this[0] = this[0] / b;
      this[1] = this[1] / b;
      return this;
    }

    addScalar(b: number) {
      this[0] = this[0] + b;
      this[1] = this[1] + b;
      return this;
    }

    subScalar(b: number) {
      this[0] = this[0] - b;
      this[1] = this[1] - b;
      return this;
    }

    minScalar(b: number) {
      this[0] = Math.min(this[0], b);
      this[1] = Math.min(this[1], b);
      return this;
    }

    maxScalar(b: number) {
      this[0] = Math.max(this[0], b);
      this[1] = Math.max(this[1], b);
      return this;
    }

    ceil() {
      this[0] = Math.ceil(this[0]);
      this[1] = Math.ceil(this[1]);
      return this;
    }

    floor() {
      this[0] = Math.floor(this[0]);
      this[1] = Math.floor(this[1]);
      return this;
    }

    abs() {
      this[0] = Math.abs(this[0]);
      this[1] = Math.abs(this[1]);
      return this;
    }

    min(b: IBaseVector<2>) {
      this[0] = Math.min(this[0], b[0]);
      this[1] = Math.min(this[1], b[1]);
      return this;
    }

    max(b: IBaseVector<2>) {
      this[0] = Math.max(this[0], b[0]);
      this[1] = Math.max(this[1], b[1]);
      return this;
    }

    clamp(min: number, max: number) {
      this[0] = Math.min(Math.max(this[0], max), min);
      this[1] = Math.min(Math.max(this[1], max), min);
      return this;
    }

    vectorDotDistance(b: IBaseVector<2>): number {
      const d0 = this[0] - b[0];
      const d1 = this[1] - b[1];
      return d0 * d0 + d1 * d1;
    }

    vectorDistance(b: IBaseVector<2>): number {
      const d0 = this[0] - (b[0] ?? 0);
      const d1 = this[1] - (b[1] ?? 0);
      return Math.sqrt(d0 * d0 + d1 * d1);
    }

    vectorDistanceSqr(b: IBaseVector<2>): number {
      const d0 = this[0] - (b[0] ?? 0);
      const d1 = this[1] - (b[1] ?? 0);
      return d0 * d0 + d1 * d1;
    }
    copy() {
      return new Vector2(this);
    }
    vectorLengthSqr(): number {
      return this.dot(this);
    }
    vectorLength(): number {
      return Math.sqrt(this.dot(this));
    }
    rot2d(A: number, axis: number = 0) {
      const x = this[0];
      const y = this[1];

      if (axis === 1) {
        this[0] = x * Math.cos(A) + y * Math.sin(A);
        this[1] = y * Math.cos(A) - x * Math.sin(A);
      } else {
        this[0] = x * Math.cos(A) - y * Math.sin(A);
        this[1] = y * Math.cos(A) + x * Math.sin(A);
      }
      return this;
    }
    dot(b: IBaseVector<2>): number {
      const ret = this[0] * b[0] + this[1] * b[1];
      // acos safe adjustment to prevent math domain errors
      if (ret >= 1.0 - DOT_NORM_SNAP_LIMIT && ret <= 1.0 + DOT_NORM_SNAP_LIMIT) return 1.0;
      if (ret >= -1.0 - DOT_NORM_SNAP_LIMIT && ret <= -1.0 + DOT_NORM_SNAP_LIMIT) return -1.0;
      return ret;
    }

    loadX(x: number) {
      this[0] = x;
      return this;
    }
    loadXY(x: number, y: number) {
      this[0] = x;
      this[1] = y;
      return this;
    }

    swapAxes(axis1: 0 | 1, axis2: 0 | 1) {
      const t = this[axis1];
      this[axis1] = this[axis2];
      this[axis2] = t;
      return this;
    }

    /** somewhat crappy spherical interpolation */
    sinterp(v2: IBaseVector<2>, t: number) {
      const l1 = this.vectorLength();
      const l2 = v2.vectorLength();

      //XXX this seems horribly incorrect.
      return this.interp(v2, t)
        .normalize()
        .mulScalar(l1 + (l2 - l1) * t);
    }

    /** perpendicular swap */
    perpSwap(axis1: 0 | 1 = 0, axis2: 0 | 1 = 1, sign = 1) {
      const tmp = this[axis1];
      this[axis1] = this[axis2] * sign;
      this[axis2] = -tmp * sign;
      return this;
    }

    normalize(): this {
      const l = this.vectorLength();
      if (l > 0.00000001) {
        this.mulScalar(1.0 / l);
      }
      return this;
    }
    /** Returns w value. */
    multVecMatrix(matrix: Matrix4, ignore_w = false) {
      const x = this[0];
      const y = this[1];
      const w = 1.0;

      this[0] = w * matrix.$matrix.m41 + x * matrix.$matrix.m11 + y * matrix.$matrix.m21;
      this[1] = w * matrix.$matrix.m42 + x * matrix.$matrix.m12 + y * matrix.$matrix.m22;

      if (!ignore_w && matrix.isPersp) {
        const w2 = w * matrix.$matrix.m44 + x * matrix.$matrix.m14 + y * matrix.$matrix.m24;

        if (w2 !== 0.0) {
          this[0] /= w2;
          this[1] /= w2;
        }
      }

      return this;
    }

    mulVecQuat(q: IQuat) {
      const t0 = -q[1] * this[0] - q[2] * this[1];
      let t1 = q[0] * this[0] - q[3] * this[1];
      let t2 = q[0] * this[1] + q[3] * this[0];

      const z = q[1] * this[1] - q[2] * this[0];
      this[0] = t1;
      this[1] = t2;

      t1 = t0 * -q[1] + this[0] * q[0] - this[1] * q[3] + z * q[2];
      t2 = t0 * -q[2] + this[1] * q[0] - z * q[1] + this[0] * q[3];

      this[0] = t1;
      this[1] = t2;

      return this;
    }

    preNormalizedAngle(v2: IBaseVector<2>) {
      const th = this.dot(v2) * 0.99999;
      return Math.acos(th);
    }

    loadSTRUCT(reader: StructReader<this>) {
      reader(this);
    }
  };
}

function createVector3(parent: typeof Array | typeof Float32Array, structName?: string) {
  return class Vector3 extends parent {
    [k: number]: number | undefined;

    0: number;
    1: number;
    2: number;
    // this is set by the parent class
    declare length: number;

    //phantom type helper
    declare LEN: 3;

    [Symbol.iterator] = parent.prototype[Symbol.iterator];
    slice = parent.prototype.slice as (start?: number, end?: number) => number[];

    static structName = structName;
    static STRUCT =
      structName !== undefined
        ? nstructjs.inlineRegister(
            this,
            `
    ${structName} {
      0: double;
      1: double;
      2: double;
    }`
          )
        : undefined;

    static normalizedDot4(
      v1: IBaseVector<3>,
      v2: IBaseVector<3>,
      v3: IBaseVector<3>,
      v4: IBaseVector<3>
    ) {
      let dx1 = v2[0] - v1[0];
      let dy1 = v2[1] - v1[1];
      let dz1 = v2[2] - v1[2];
      let dx2 = v4[0] - v3[0];
      let dy2 = v4[1] - v3[1];
      let dz2 = v4[2] - v3[2];
      // normalize
      let l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1 + dz1 * dz1);
      let l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2 + dz2 * dz2);

      // normalize
      l1 = l1 > 0.0000001 ? 1.0 / l1 : 0.0;
      l2 = l2 > 0.0000001 ? 1.0 / l2 : 0.0;
      dx1 *= l1;
      dy1 *= l1;
      dz1 *= l1;
      dx2 *= l2;
      dy2 *= l2;
      dz2 *= l2;

      return dx1 * dx2 + dy1 * dy2 + dz1 * dz2;
    }

    static normalizedDot3(v1: IBaseVector<3>, center: IBaseVector<3>, v2: IBaseVector<3>) {
      let dx1 = v1[0] - center[0];
      let dy1 = v1[1] - center[1];
      let dz1 = v1[2] - center[2];
      let dx2 = v2[0] - center[0];
      let dy2 = v2[1] - center[1];
      let dz2 = v2[2] - center[2];
      // normalize
      let l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1 + dz1 * dz1);
      let l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2 + dz2 * dz2);

      // normalize
      l1 = l1 > 0.0000001 ? 1.0 / l1 : 0.0;
      l2 = l2 > 0.0000001 ? 1.0 / l2 : 0.0;
      dx1 *= l1;
      dy1 *= l1;
      dz1 *= l1;
      dx2 *= l2;
      dy2 *= l2;
      dz2 *= l2;

      return dx1 * dx2 + dy1 * dy2 + dz1 * dz2;
    }

    constructor(existing?: number[] | IBaseVector<3>) {
      super(3);
      if (existing !== undefined) {
        this[0] = existing[0] ?? 0.0;
        this[1] = existing[1] ?? 0.0;
        this[2] = existing[2] ?? 0.0;
      } else {
        this[0] = 0;
        this[1] = 0;
        this[2] = 0;
      }
    }

    load(existing: number[] | IBaseVector<3>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      this[2] = existing[2];
      return this;
    }

    // load2/3/4 methods

    load2(existing: number[] | IBaseVector<2>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      return this;
    }

    load3(existing: number[] | IBaseVector<3>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      this[2] = existing[2];
      return this;
    }

    normalizedDot(b: IBaseVector<3>): number {
      const l = this.vectorLength() * b.vectorLength();
      return l > 0.00000001 ? this.dot(b) / l : 0.0;
    }
    equals(b: IBaseVector<3>) {
      return this[0] === b[0] && this[1] === b[1] && this[2] === b[2];
    }

    zero() {
      this[0] = 0.0;
      this[1] = 0.0;
      this[2] = 0.0;
      return this;
    }

    negate() {
      this[0] = -this[0];
      this[1] = -this[1];
      this[2] = -this[2];
      return this;
    }

    combine(b: IBaseVector<3>, u: number, v: number) {
      this[0] = this[0] * u + b[0] * v;
      this[1] = this[1] * u + b[1] * v;
      this[2] = this[2] * u + b[2] * v;
      return this;
    }

    interp(b: IBaseVector<3>, t: number) {
      this[0] = this[0] + (b[0] - this[0]) * t;
      this[1] = this[1] + (b[1] - this[1]) * t;
      this[2] = this[2] + (b[2] - this[2]) * t;
      return this;
    }

    add(b: IBaseVector<3>) {
      this[0] = this[0] + b[0];
      this[1] = this[1] + b[1];
      this[2] = this[2] + b[2];
      return this;
    }

    addFac(b: IBaseVector<3>, f: number) {
      this[0] = this[0] + b[0] * f;
      this[1] = this[1] + b[1] * f;
      this[2] = this[2] + b[2] * f;
      return this;
    }

    fract() {
      this[0] = Math.fract(this[0]);
      this[1] = Math.fract(this[1]);
      this[2] = Math.fract(this[2]);
      return this;
    }

    sub(b: IBaseVector<3>) {
      this[0] = this[0] - b[0];
      this[1] = this[1] - b[1];
      this[2] = this[2] - b[2];
      return this;
    }

    mul(b: IBaseVector<3>) {
      this[0] = this[0] * b[0];
      this[1] = this[1] * b[1];
      this[2] = this[2] * b[2];
      return this;
    }

    div(b: IBaseVector<3>) {
      this[0] = this[0] / b[0];
      this[1] = this[1] / b[1];
      this[2] = this[2] / b[2];
      return this;
    }

    mulScalar(b: number) {
      this[0] = this[0] * b;
      this[1] = this[1] * b;
      this[2] = this[2] * b;
      return this;
    }

    divScalar(b: number) {
      this[0] = this[0] / b;
      this[1] = this[1] / b;
      this[2] = this[2] / b;
      return this;
    }

    addScalar(b: number) {
      this[0] = this[0] + b;
      this[1] = this[1] + b;
      this[2] = this[2] + b;
      return this;
    }

    subScalar(b: number) {
      this[0] = this[0] - b;
      this[1] = this[1] - b;
      this[2] = this[2] - b;
      return this;
    }

    minScalar(b: number) {
      this[0] = Math.min(this[0], b);
      this[1] = Math.min(this[1], b);
      this[2] = Math.min(this[2], b);
      return this;
    }

    maxScalar(b: number) {
      this[0] = Math.max(this[0], b);
      this[1] = Math.max(this[1], b);
      this[2] = Math.max(this[2], b);
      return this;
    }

    ceil() {
      this[0] = Math.ceil(this[0]);
      this[1] = Math.ceil(this[1]);
      this[2] = Math.ceil(this[2]);
      return this;
    }

    floor() {
      this[0] = Math.floor(this[0]);
      this[1] = Math.floor(this[1]);
      this[2] = Math.floor(this[2]);
      return this;
    }

    abs() {
      this[0] = Math.abs(this[0]);
      this[1] = Math.abs(this[1]);
      this[2] = Math.abs(this[2]);
      return this;
    }

    min(b: IBaseVector<3>) {
      this[0] = Math.min(this[0], b[0]);
      this[1] = Math.min(this[1], b[1]);
      this[2] = Math.min(this[2], b[2]);
      return this;
    }

    max(b: IBaseVector<3>) {
      this[0] = Math.max(this[0], b[0]);
      this[1] = Math.max(this[1], b[1]);
      this[2] = Math.max(this[2], b[2]);
      return this;
    }

    clamp(min: number, max: number) {
      this[0] = Math.min(Math.max(this[0], max), min);
      this[1] = Math.min(Math.max(this[1], max), min);
      this[2] = Math.min(Math.max(this[2], max), min);
      return this;
    }

    vectorDotDistance(b: IBaseVector<3>): number {
      const d0 = this[0] - b[0];
      const d1 = this[1] - b[1];
      const d2 = this[2] - b[2];
      return d0 * d0 + d1 * d1 + d2 * d2;
    }

    vectorDistance(b: IBaseVector<3>): number {
      const d0 = this[0] - (b[0] ?? 0);
      const d1 = this[1] - (b[1] ?? 0);
      const d2 = this[2] - (b[2] ?? 0);
      return Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
    }

    vectorDistanceSqr(b: IBaseVector<3>): number {
      const d0 = this[0] - (b[0] ?? 0);
      const d1 = this[1] - (b[1] ?? 0);
      const d2 = this[2] - (b[2] ?? 0);
      return d0 * d0 + d1 * d1 + d2 * d2;
    }
    copy() {
      return new Vector3(this);
    }
    vectorLengthSqr(): number {
      return this.dot(this);
    }
    vectorLength(): number {
      return Math.sqrt(this.dot(this));
    }
    rot2d(A: number, axis: number = 0) {
      const x = this[0];
      const y = this[1];

      if (axis === 1) {
        this[0] = x * Math.cos(A) + y * Math.sin(A);
        this[1] = y * Math.cos(A) - x * Math.sin(A);
      } else {
        this[0] = x * Math.cos(A) - y * Math.sin(A);
        this[1] = y * Math.cos(A) + x * Math.sin(A);
      }
      return this;
    }
    dot(b: IBaseVector<3>): number {
      const ret = this[0] * b[0] + this[1] * b[1] + this[2] * b[2];
      // acos safe adjustment to prevent math domain errors
      if (ret >= 1.0 - DOT_NORM_SNAP_LIMIT && ret <= 1.0 + DOT_NORM_SNAP_LIMIT) return 1.0;
      if (ret >= -1.0 - DOT_NORM_SNAP_LIMIT && ret <= -1.0 + DOT_NORM_SNAP_LIMIT) return -1.0;
      return ret;
    }

    loadX(x: number) {
      this[0] = x;
      return this;
    }
    loadXY(x: number, y: number) {
      this[0] = x;
      this[1] = y;
      return this;
    }
    loadXYZ(x: number, y: number, z: number) {
      this[0] = x;
      this[1] = y;
      this[2] = z;
      return this;
    }

    swapAxes(axis1: 0 | 1 | 2, axis2: 0 | 1 | 2) {
      const t = this[axis1];
      this[axis1] = this[axis2];
      this[axis2] = t;
      return this;
    }

    /** somewhat crappy spherical interpolation */
    sinterp(v2: IBaseVector<3>, t: number) {
      const l1 = this.vectorLength();
      const l2 = v2.vectorLength();

      //XXX this seems horribly incorrect.
      return this.interp(v2, t)
        .normalize()
        .mulScalar(l1 + (l2 - l1) * t);
    }

    /** perpendicular swap */
    perpSwap(axis1: 0 | 1 | 2 = 0, axis2: 0 | 1 | 2 = 1, sign = 1) {
      const tmp = this[axis1];
      this[axis1] = this[axis2] * sign;
      this[axis2] = -tmp * sign;
      return this;
    }

    normalize(): this {
      const l = this.vectorLength();
      if (l > 0.00000001) {
        this.mulScalar(1.0 / l);
      }
      return this;
    }
    /** Returns w value. */
    multVecMatrix(matrix: Matrix4, ignore_w = false) {
      if (ignore_w === undefined) {
        ignore_w = false;
      }
      const x = this[0];
      const y = this[1];
      const z = this[2];
      this[0] =
        matrix.$matrix.m41 +
        x * matrix.$matrix.m11 +
        y * matrix.$matrix.m21 +
        z * matrix.$matrix.m31;
      this[1] =
        matrix.$matrix.m42 +
        x * matrix.$matrix.m12 +
        y * matrix.$matrix.m22 +
        z * matrix.$matrix.m32;
      this[2] =
        matrix.$matrix.m43 +
        x * matrix.$matrix.m13 +
        y * matrix.$matrix.m23 +
        z * matrix.$matrix.m33;
      const w =
        matrix.$matrix.m44 +
        x * matrix.$matrix.m14 +
        y * matrix.$matrix.m24 +
        z * matrix.$matrix.m34;

      if (!ignore_w && w !== 1 && w !== 0 && matrix.isPersp) {
        this[0] /= w;
        this[1] /= w;
        this[2] /= w;
      }
      return w;
    }
    mulVecQuat(q: IQuat) {
      const t0 = -q[1] * this[0] - q[2] * this[1] - q[3] * this[2];
      let t1 = q[0] * this[0] + q[2] * this[2] - q[3] * this[1];
      let t2 = q[0] * this[1] + q[3] * this[0] - q[1] * this[2];

      this[2] = q[0] * this[2] + q[1] * this[1] - q[2] * this[0];
      this[0] = t1;
      this[1] = t2;

      t1 = t0 * -q[1] + this[0] * q[0] - this[1] * q[3] + this[2] * q[2];
      t2 = t0 * -q[2] + this[1] * q[0] - this[2] * q[1] + this[0] * q[3];

      this[2] = t0 * -q[3] + this[2] * q[0] - this[0] * q[2] + this[1] * q[1];
      this[0] = t1;
      this[1] = t2;

      return this;
    }

    cross(v: IBaseVector<3>) {
      const x = this[1] * v[2] - this[2] * v[1];
      const y = this[2] * v[0] - this[0] * v[2];
      const z = this[0] * v[1] - this[1] * v[0];

      this[0] = x;
      this[1] = y;
      this[2] = z;

      return this;
    }

    preNormalizedAngle(v2: IBaseVector<3>) {
      const th = this.dot(v2) * 0.99999;
      return Math.acos(th);
    }

    toCSS() {
      const r = ~~(this[0] * 255);
      const g = ~~(this[1] * 255);
      const b = ~~(this[2] * 255);
      return `rgb(${r},${g},${b})`;
    }

    loadSTRUCT(reader: StructReader<this>) {
      reader(this);
    }
  };
}

function createVector4(parent: typeof Array | typeof Float32Array, structName?: string) {
  return class Vector4 extends parent {
    [k: number]: number | undefined;

    0: number;
    1: number;
    2: number;
    3: number;
    // this is set by the parent class
    declare length: number;

    //phantom type helper
    declare LEN: 4;

    [Symbol.iterator] = parent.prototype[Symbol.iterator];
    slice = parent.prototype.slice as (start?: number, end?: number) => number[];

    static structName = structName;
    static STRUCT =
      structName !== undefined
        ? nstructjs.inlineRegister(
            this,
            `
    ${structName} {
      0: double;
      1: double;
      2: double;
      3: double;
    }`
          )
        : undefined;

    static normalizedDot4(
      v1: IBaseVector<4>,
      v2: IBaseVector<4>,
      v3: IBaseVector<4>,
      v4: IBaseVector<4>
    ) {
      let dx1 = v2[0] - v1[0];
      let dy1 = v2[1] - v1[1];
      let dz1 = v2[2] - v1[2];
      let dw1 = v2[3] - v1[3];
      let dx2 = v4[0] - v3[0];
      let dy2 = v4[1] - v3[1];
      let dz2 = v4[2] - v3[2];
      let dw2 = v4[3] - v3[3];
      // normalize
      let l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1 + dz1 * dz1 + dw1 * dw1);
      let l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2 + dz2 * dz2 + dw2 * dw2);

      // normalize
      l1 = l1 > 0.0000001 ? 1.0 / l1 : 0.0;
      l2 = l2 > 0.0000001 ? 1.0 / l2 : 0.0;
      dx1 *= l1;
      dy1 *= l1;
      dz1 *= l1;
      dw1 *= l1;
      dx2 *= l2;
      dy2 *= l2;
      dz2 *= l2;
      dw2 *= l2;

      return dx1 * dx2 + dy1 * dy2 + dz1 * dz2 + dw1 * dw2;
    }

    static normalizedDot3(v1: IBaseVector<4>, center: IBaseVector<4>, v2: IBaseVector<4>) {
      let dx1 = v1[0] - center[0];
      let dy1 = v1[1] - center[1];
      let dz1 = v1[2] - center[2];
      let dw1 = v1[3] - center[3];
      let dx2 = v2[0] - center[0];
      let dy2 = v2[1] - center[1];
      let dz2 = v2[2] - center[2];
      let dw2 = v2[3] - center[3];
      // normalize
      let l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1 + dz1 * dz1 + dw1 * dw1);
      let l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2 + dz2 * dz2 + dw2 * dw2);

      // normalize
      l1 = l1 > 0.0000001 ? 1.0 / l1 : 0.0;
      l2 = l2 > 0.0000001 ? 1.0 / l2 : 0.0;
      dx1 *= l1;
      dy1 *= l1;
      dz1 *= l1;
      dw1 *= l1;
      dx2 *= l2;
      dy2 *= l2;
      dz2 *= l2;
      dw2 *= l2;

      return dx1 * dx2 + dy1 * dy2 + dz1 * dz2 + dw1 * dw2;
    }

    constructor(existing?: number[] | IBaseVector<4>) {
      super(4);
      if (existing !== undefined) {
        this[0] = existing[0] ?? 0.0;
        this[1] = existing[1] ?? 0.0;
        this[2] = existing[2] ?? 0.0;
        this[3] = existing[3] ?? 0.0;
      } else {
        this[0] = 0;
        this[1] = 0;
        this[2] = 0;
        this[3] = 0;
      }
    }

    load(existing: number[] | IBaseVector<4>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      this[2] = existing[2];
      this[3] = existing[3];
      return this;
    }

    // load2/3/4 methods

    load2(existing: number[] | IBaseVector<2>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      return this;
    }

    load3(existing: number[] | IBaseVector<3>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      this[2] = existing[2];
      return this;
    }

    load4(existing: number[] | IBaseVector<4>): this {
      this[0] = existing[0];
      this[1] = existing[1];
      this[2] = existing[2];
      this[3] = existing[3];
      return this;
    }

    normalizedDot(b: IBaseVector<4>): number {
      const l = this.vectorLength() * b.vectorLength();
      return l > 0.00000001 ? this.dot(b) / l : 0.0;
    }
    equals(b: IBaseVector<4>) {
      return this[0] === b[0] && this[1] === b[1] && this[2] === b[2] && this[3] === b[3];
    }

    zero() {
      this[0] = 0.0;
      this[1] = 0.0;
      this[2] = 0.0;
      this[3] = 0.0;
      return this;
    }

    negate() {
      this[0] = -this[0];
      this[1] = -this[1];
      this[2] = -this[2];
      this[3] = -this[3];
      return this;
    }

    combine(b: IBaseVector<4>, u: number, v: number) {
      this[0] = this[0] * u + b[0] * v;
      this[1] = this[1] * u + b[1] * v;
      this[2] = this[2] * u + b[2] * v;
      this[3] = this[3] * u + b[3] * v;
      return this;
    }

    interp(b: IBaseVector<4>, t: number) {
      this[0] = this[0] + (b[0] - this[0]) * t;
      this[1] = this[1] + (b[1] - this[1]) * t;
      this[2] = this[2] + (b[2] - this[2]) * t;
      this[3] = this[3] + (b[3] - this[3]) * t;
      return this;
    }

    add(b: IBaseVector<4>) {
      this[0] = this[0] + b[0];
      this[1] = this[1] + b[1];
      this[2] = this[2] + b[2];
      this[3] = this[3] + b[3];
      return this;
    }

    addFac(b: IBaseVector<4>, f: number) {
      this[0] = this[0] + b[0] * f;
      this[1] = this[1] + b[1] * f;
      this[2] = this[2] + b[2] * f;
      this[3] = this[3] + b[3] * f;
      return this;
    }

    fract() {
      this[0] = Math.fract(this[0]);
      this[1] = Math.fract(this[1]);
      this[2] = Math.fract(this[2]);
      this[3] = Math.fract(this[3]);
      return this;
    }

    sub(b: IBaseVector<4>) {
      this[0] = this[0] - b[0];
      this[1] = this[1] - b[1];
      this[2] = this[2] - b[2];
      this[3] = this[3] - b[3];
      return this;
    }

    mul(b: IBaseVector<4>) {
      this[0] = this[0] * b[0];
      this[1] = this[1] * b[1];
      this[2] = this[2] * b[2];
      this[3] = this[3] * b[3];
      return this;
    }

    div(b: IBaseVector<4>) {
      this[0] = this[0] / b[0];
      this[1] = this[1] / b[1];
      this[2] = this[2] / b[2];
      this[3] = this[3] / b[3];
      return this;
    }

    mulScalar(b: number) {
      this[0] = this[0] * b;
      this[1] = this[1] * b;
      this[2] = this[2] * b;
      this[3] = this[3] * b;
      return this;
    }

    divScalar(b: number) {
      this[0] = this[0] / b;
      this[1] = this[1] / b;
      this[2] = this[2] / b;
      this[3] = this[3] / b;
      return this;
    }

    addScalar(b: number) {
      this[0] = this[0] + b;
      this[1] = this[1] + b;
      this[2] = this[2] + b;
      this[3] = this[3] + b;
      return this;
    }

    subScalar(b: number) {
      this[0] = this[0] - b;
      this[1] = this[1] - b;
      this[2] = this[2] - b;
      this[3] = this[3] - b;
      return this;
    }

    minScalar(b: number) {
      this[0] = Math.min(this[0], b);
      this[1] = Math.min(this[1], b);
      this[2] = Math.min(this[2], b);
      this[3] = Math.min(this[3], b);
      return this;
    }

    maxScalar(b: number) {
      this[0] = Math.max(this[0], b);
      this[1] = Math.max(this[1], b);
      this[2] = Math.max(this[2], b);
      this[3] = Math.max(this[3], b);
      return this;
    }

    ceil() {
      this[0] = Math.ceil(this[0]);
      this[1] = Math.ceil(this[1]);
      this[2] = Math.ceil(this[2]);
      this[3] = Math.ceil(this[3]);
      return this;
    }

    floor() {
      this[0] = Math.floor(this[0]);
      this[1] = Math.floor(this[1]);
      this[2] = Math.floor(this[2]);
      this[3] = Math.floor(this[3]);
      return this;
    }

    abs() {
      this[0] = Math.abs(this[0]);
      this[1] = Math.abs(this[1]);
      this[2] = Math.abs(this[2]);
      this[3] = Math.abs(this[3]);
      return this;
    }

    min(b: IBaseVector<4>) {
      this[0] = Math.min(this[0], b[0]);
      this[1] = Math.min(this[1], b[1]);
      this[2] = Math.min(this[2], b[2]);
      this[3] = Math.min(this[3], b[3]);
      return this;
    }

    max(b: IBaseVector<4>) {
      this[0] = Math.max(this[0], b[0]);
      this[1] = Math.max(this[1], b[1]);
      this[2] = Math.max(this[2], b[2]);
      this[3] = Math.max(this[3], b[3]);
      return this;
    }

    clamp(min: number, max: number) {
      this[0] = Math.min(Math.max(this[0], max), min);
      this[1] = Math.min(Math.max(this[1], max), min);
      this[2] = Math.min(Math.max(this[2], max), min);
      this[3] = Math.min(Math.max(this[3], max), min);
      return this;
    }

    vectorDotDistance(b: IBaseVector<4>): number {
      const d0 = this[0] - b[0];
      const d1 = this[1] - b[1];
      const d2 = this[2] - b[2];
      const d3 = this[3] - b[3];
      return d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
    }

    vectorDistance(b: IBaseVector<4>): number {
      const d0 = this[0] - (b[0] ?? 0);
      const d1 = this[1] - (b[1] ?? 0);
      const d2 = this[2] - (b[2] ?? 0);
      const d3 = this[3] - (b[3] ?? 0);
      return Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3);
    }

    vectorDistanceSqr(b: IBaseVector<4>): number {
      const d0 = this[0] - (b[0] ?? 0);
      const d1 = this[1] - (b[1] ?? 0);
      const d2 = this[2] - (b[2] ?? 0);
      const d3 = this[3] - (b[3] ?? 0);
      return d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
    }
    copy() {
      return new Vector4(this);
    }
    vectorLengthSqr(): number {
      return this.dot(this);
    }
    vectorLength(): number {
      return Math.sqrt(this.dot(this));
    }
    rot2d(A: number, axis: number = 0) {
      const x = this[0];
      const y = this[1];

      if (axis === 1) {
        this[0] = x * Math.cos(A) + y * Math.sin(A);
        this[1] = y * Math.cos(A) - x * Math.sin(A);
      } else {
        this[0] = x * Math.cos(A) - y * Math.sin(A);
        this[1] = y * Math.cos(A) + x * Math.sin(A);
      }
      return this;
    }
    dot(b: IBaseVector<4>): number {
      const ret = this[0] * b[0] + this[1] * b[1] + this[2] * b[2] + this[3] * b[3];
      // acos safe adjustment to prevent math domain errors
      if (ret >= 1.0 - DOT_NORM_SNAP_LIMIT && ret <= 1.0 + DOT_NORM_SNAP_LIMIT) return 1.0;
      if (ret >= -1.0 - DOT_NORM_SNAP_LIMIT && ret <= -1.0 + DOT_NORM_SNAP_LIMIT) return -1.0;
      return ret;
    }

    loadX(x: number) {
      this[0] = x;
      return this;
    }
    loadXY(x: number, y: number) {
      this[0] = x;
      this[1] = y;
      return this;
    }
    loadXYZ(x: number, y: number, z: number) {
      this[0] = x;
      this[1] = y;
      this[2] = z;
      return this;
    }
    loadXYZW(x: number, y: number, z: number, w: number) {
      this[0] = x;
      this[1] = y;
      this[2] = z;
      this[3] = w;
      return this;
    }

    swapAxes(axis1: 0 | 1 | 2 | 3, axis2: 0 | 1 | 2 | 3) {
      const t = this[axis1];
      this[axis1] = this[axis2];
      this[axis2] = t;
      return this;
    }

    /** somewhat crappy spherical interpolation */
    sinterp(v2: IBaseVector<4>, t: number) {
      const l1 = this.vectorLength();
      const l2 = v2.vectorLength();

      //XXX this seems horribly incorrect.
      return this.interp(v2, t)
        .normalize()
        .mulScalar(l1 + (l2 - l1) * t);
    }

    /** perpendicular swap */
    perpSwap(axis1: 0 | 1 | 2 | 3 = 0, axis2: 0 | 1 | 2 | 3 = 1, sign = 1) {
      const tmp = this[axis1];
      this[axis1] = this[axis2] * sign;
      this[axis2] = -tmp * sign;
      return this;
    }

    normalize(): this {
      const l = this.vectorLength();
      if (l > 0.00000001) {
        this.mulScalar(1.0 / l);
      }
      return this;
    }
    /** Returns w value. */
    multVecMatrix(matrix: Matrix4): number {
      const x = this[0];
      const y = this[1];
      const z = this[2];
      const w = this[3];

      this[0] =
        w * matrix.$matrix.m41 +
        x * matrix.$matrix.m11 +
        y * matrix.$matrix.m21 +
        z * matrix.$matrix.m31;
      this[1] =
        w * matrix.$matrix.m42 +
        x * matrix.$matrix.m12 +
        y * matrix.$matrix.m22 +
        z * matrix.$matrix.m32;
      this[2] =
        w * matrix.$matrix.m43 +
        x * matrix.$matrix.m13 +
        y * matrix.$matrix.m23 +
        z * matrix.$matrix.m33;
      this[3] =
        w * matrix.$matrix.m44 +
        x * matrix.$matrix.m14 +
        y * matrix.$matrix.m24 +
        z * matrix.$matrix.m34;

      return this[3];
    }

    mulVecQuat(q: IQuat) {
      const t0 = -q[1] * this[0] - q[2] * this[1] - q[3] * this[2];
      let t1 = q[0] * this[0] + q[2] * this[2] - q[3] * this[1];
      let t2 = q[0] * this[1] + q[3] * this[0] - q[1] * this[2];

      this[2] = q[0] * this[2] + q[1] * this[1] - q[2] * this[0];
      this[0] = t1;
      this[1] = t2;

      t1 = t0 * -q[1] + this[0] * q[0] - this[1] * q[3] + this[2] * q[2];
      t2 = t0 * -q[2] + this[1] * q[0] - this[2] * q[1] + this[0] * q[3];

      this[2] = t0 * -q[3] + this[2] * q[0] - this[0] * q[2] + this[1] * q[1];
      this[0] = t1;
      this[1] = t2;

      return this;
    }

    cross(v: IBaseVector<4>) {
      const x = this[1] * v[2] - this[2] * v[1];
      const y = this[2] * v[0] - this[0] * v[2];
      const z = this[0] * v[1] - this[1] * v[0];

      this[0] = x;
      this[1] = y;
      this[2] = z;

      return this;
    }

    preNormalizedAngle(v2: IBaseVector<4>) {
      const th = this.dot(v2) * 0.99999;
      return Math.acos(th);
    }

    toCSS() {
      const r = ~~(this[0] * 255);
      const g = ~~(this[1] * 255);
      const b = ~~(this[2] * 255);
      return `rgb(${r},${g},${b},${this[3]})`;
    }

    loadSTRUCT(reader: StructReader<this>) {
      reader(this);
    }
  };
}

export const Vector2 = createVector2(Array, "vec2");
export const Vector3 = createVector3(Array, "vec3");
export const Vector4 = createVector4(Array, "vec4");
export type Vector2 = InstanceType<typeof Vector2>;
export type Vector3 = InstanceType<typeof Vector3>;
export type Vector4 = InstanceType<typeof Vector4>;

const _quat_vs3_temps = util.cachering.fromConstructor(Vector3, 64);

export class Quat extends Vector4 {
  makeUnitQuat(): this {
    this[0] = 1.0;
    this[1] = this[2] = this[3] = 0.0;
    return this;
  }

  isZero(): boolean {
    return this[0] === 0 && this[1] === 0 && this[2] === 0 && this[3] === 0;
  }

  mulQuat(qt: this) {
    const a = this[0] * qt[0] - this[1] * qt[1] - this[2] * qt[2] - this[3] * qt[3];
    const b = this[0] * qt[1] + this[1] * qt[0] + this[2] * qt[3] - this[3] * qt[2];
    const c = this[0] * qt[2] + this[2] * qt[0] + this[3] * qt[1] - this[1] * qt[3];
    this[3] = this[0] * qt[3] + this[3] * qt[0] + this[1] * qt[2] - this[2] * qt[1];
    this[0] = a;
    this[1] = b;
    this[2] = c;
    return this;
  }

  conjugate(): this {
    this[1] = -this[1];
    this[2] = -this[2];
    this[3] = -this[3];
    return this;
  }

  dotWithQuat(q2: this) {
    return this[0] * q2[0] + this[1] * q2[1] + this[2] * q2[2] + this[3] * q2[3];
  }

  canInvert(): boolean {
    return this.dot(this) !== 0.0;
  }

  invert(): this {
    const f = this.dot(this);
    if (f === 0.0) return this;

    this.mulScalar(1.0 / f);
    return this;
  }

  sub(q2: this): this {
    const nq2 = new Quat();

    nq2[0] = -q2[0];
    nq2[1] = q2[1];
    nq2[2] = q2[2];
    nq2[3] = q2[3];

    this.mul(nq2 as this);
    return this;
  }

  /** if m is not undefined, will be used as output */
  toMatrix(m?: Matrix4): Matrix4 {
    if (m === undefined) {
      m = new Matrix4();
    }

    const q0 = M_SQRT2 * this[0];
    const q1 = M_SQRT2 * this[1];
    const q2 = M_SQRT2 * this[2];
    const q3 = M_SQRT2 * this[3];
    const qda = q0 * q1;
    const qdb = q0 * q2;
    const qdc = q0 * q3;
    const qaa = q1 * q1;
    const qab = q1 * q2;
    const qac = q1 * q3;
    const qbb = q2 * q2;
    const qbc = q2 * q3;
    const qcc = q3 * q3;
    m.$matrix.m11 = 1.0 - qbb - qcc;
    m.$matrix.m12 = qdc + qab;
    m.$matrix.m13 = -qdb + qac;
    m.$matrix.m14 = 0.0;
    m.$matrix.m21 = -qdc + qab;
    m.$matrix.m22 = 1.0 - qaa - qcc;
    m.$matrix.m23 = qda + qbc;
    m.$matrix.m24 = 0.0;
    m.$matrix.m31 = qdb + qac;
    m.$matrix.m32 = -qda + qbc;
    m.$matrix.m33 = 1.0 - qaa - qbb;
    m.$matrix.m34 = 0.0;
    m.$matrix.m41 = m.$matrix.m42 = m.$matrix.m43 = 0.0;
    m.$matrix.m44 = 1.0;

    return m;
  }

  matrixToQuat(wmat: Matrix4): this {
    const mat = vec_temp_mats.next();
    mat.load(wmat);

    mat.$matrix.m41 = mat.$matrix.m42 = mat.$matrix.m43 = 0;
    mat.$matrix.m44 = 1.0;

    const r1 = new Vector3([mat.$matrix.m11, mat.$matrix.m12, mat.$matrix.m13]);
    const r2 = new Vector3([mat.$matrix.m21, mat.$matrix.m22, mat.$matrix.m23]);
    const r3 = new Vector3([mat.$matrix.m31, mat.$matrix.m32, mat.$matrix.m33]);

    r1.normalize();
    r2.normalize();
    r3.normalize();

    mat.$matrix.m11 = r1[0];
    mat.$matrix.m12 = r1[1];
    mat.$matrix.m13 = r1[2];
    mat.$matrix.m21 = r2[0];
    mat.$matrix.m22 = r2[1];
    mat.$matrix.m23 = r2[2];
    mat.$matrix.m31 = r3[0];
    mat.$matrix.m32 = r3[1];
    mat.$matrix.m33 = r3[2];
    const tr = 0.25 * (1.0 + mat.$matrix.m11 + mat.$matrix.m22 + mat.$matrix.m33);
    let s;
    if (tr > FLT_EPSILON) {
      s = Math.sqrt(tr);
      this[0] = s;
      s = 1.0 / (4.0 * s);
      this[1] = (mat.$matrix.m23 - mat.$matrix.m32) * s;
      this[2] = (mat.$matrix.m31 - mat.$matrix.m13) * s;
      this[3] = (mat.$matrix.m12 - mat.$matrix.m21) * s;
    } else {
      if (mat.$matrix.m11 > mat.$matrix.m22 && mat.$matrix.m11 > mat.$matrix.m33) {
        s = 2.0 * Math.sqrt(1.0 + mat.$matrix.m11 - mat.$matrix.m22 - mat.$matrix.m33);
        this[1] = 0.25 * s;
        s = 1.0 / s;
        this[0] = (mat.$matrix.m32 - mat.$matrix.m23) * s;
        this[2] = (mat.$matrix.m21 + mat.$matrix.m12) * s;
        this[3] = (mat.$matrix.m31 + mat.$matrix.m13) * s;
      } else if (mat.$matrix.m22 > mat.$matrix.m33) {
        s = 2.0 * Math.sqrt(1.0 + mat.$matrix.m22 - mat.$matrix.m11 - mat.$matrix.m33);
        this[2] = 0.25 * s;
        s = 1.0 / s;
        this[0] = (mat.$matrix.m31 - mat.$matrix.m13) * s;
        this[1] = (mat.$matrix.m21 + mat.$matrix.m12) * s;
        this[3] = (mat.$matrix.m32 + mat.$matrix.m23) * s;
      } else {
        s = 2.0 * Math.sqrt(1.0 + mat.$matrix.m33 - mat.$matrix.m11 - mat.$matrix.m22);
        this[3] = 0.25 * s;
        s = 1.0 / s;
        this[0] = (mat.$matrix.m21 - mat.$matrix.m12) * s;
        this[1] = (mat.$matrix.m31 + mat.$matrix.m13) * s;
        this[2] = (mat.$matrix.m32 + mat.$matrix.m23) * s;
      }
    }
    this.normalize();
    return this;
  }

  normalize() {
    const len = Math.sqrt(this.dot(this));

    if (len !== 0.0) {
      this.mulScalar(1.0 / len);
    } else {
      this[1] = 1.0;
      this[0] = this[2] = this[3] = 0.0;
    }
    return this;
  }

  axisAngleToQuat(axis: IBaseVector<3>, angle: number) {
    const nor = _quat_vs3_temps.next().load(axis);
    nor.normalize();

    if (nor.dot(nor) !== 0.0) {
      const phi = angle / 2.0;
      const si = Math.sin(phi);
      this[0] = Math.cos(phi);
      this[1] = nor[0] * si;
      this[2] = nor[1] * si;
      this[3] = nor[2] * si;
    } else {
      this.makeUnitQuat();
    }

    return this;
  }

  rotationBetweenVecs(v1_: IBaseVector<3>, v2_: IBaseVector<3>, fac = 1.0) {
    const v1 = new Vector3(v1_);
    const v2 = new Vector3(v2_);
    v1.normalize();
    v2.normalize();

    if (Math.abs(v1.dot(v2)) > 0.9999) {
      this.makeUnitQuat();
      return this;
    }

    const axis = new Vector3(v1);
    axis.cross(v2);

    const angle = v1.preNormalizedAngle(v2) * fac;
    this.axisAngleToQuat(axis, angle);

    return this;
  }

  quatInterp(quat2: this, t: number) {
    const quat = new Quat();
    let cosom = this[0] * quat2[0] + this[1] * quat2[1] + this[2] * quat2[2] + this[3] * quat2[3];
    if (cosom < 0.0) {
      cosom = -cosom;
      quat[0] = -this[0];
      quat[1] = -this[1];
      quat[2] = -this[2];
      quat[3] = -this[3];
    } else {
      quat[0] = this[0];
      quat[1] = this[1];
      quat[2] = this[2];
      quat[3] = this[3];
    }

    let omega;
    let sinom;
    let sc1;
    let sc2;
    if (1.0 - cosom > 0.0001) {
      omega = Math.acos(cosom);
      sinom = Math.sin(omega);
      sc1 = Math.sin((1.0 - t) * omega) / sinom;
      sc2 = Math.sin(t * omega) / sinom;
    } else {
      sc1 = 1.0 - t;
      sc2 = t;
    }
    this[0] = sc1 * quat[0] + sc2 * quat2[0];
    this[1] = sc1 * quat[1] + sc2 * quat2[1];
    this[2] = sc1 * quat[2] + sc2 * quat2[2];
    this[3] = sc1 * quat[3] + sc2 * quat2[3];

    return this;
  }
}

Quat.STRUCT =
  nstructjs.inherit(Quat, Vector4, "quat") +
  `
}`;
nstructjs.register(Quat);
/** Incredibly old matrix class. */
export const EulerOrders = {
  XYZ: 0,
  XZY: 1,
  YXZ: 2,
  YZX: 3,
  ZXY: 4,
  ZYX: 5,
};
export type EulerOrders = (typeof EulerOrders)[keyof typeof EulerOrders];

function myclamp(f: number, a: number, b: number) {
  return Math.min(Math.max(f, a), b);
}

class internal_matrix {
  m11: number;
  m12: number;
  m13: number;
  m14: number;
  m21: number;
  m22: number;
  m23: number;
  m24: number;
  m31: number;
  m32: number;
  m33: number;
  m34: number;
  m41: number;
  m42: number;
  m43: number;
  m44: number;

  constructor() {
    this.m11 = 1.0;
    this.m12 = 0.0;
    this.m13 = 0.0;
    this.m14 = 0.0;
    this.m21 = 0.0;
    this.m22 = 1.0;
    this.m23 = 0.0;
    this.m24 = 0.0;
    this.m31 = 0.0;
    this.m32 = 0.0;
    this.m33 = 1.0;
    this.m34 = 0.0;
    this.m41 = 0.0;
    this.m42 = 0.0;
    this.m43 = 0.0;
    this.m44 = 1.0;
  }
}

export class Matrix4 {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
    mat4 {
      mat      : array(float) | this.getAsArray();
      isPersp  : bool         | this.isPersp;
    }
  `
  );
  static setUniformArray?: number[];
  static setUniformWebGLArray?: Float32Array;

  $matrix: internal_matrix;
  isPersp: boolean;

  constructor(m?: Matrix4 | number[] | Float32Array | Float64Array) {
    this.$matrix = new internal_matrix();
    this.isPersp = false;

    if (typeof m === "object") {
      if ("length" in m && m.length >= 16) {
        this.load(m as number[]);
      } else if (m instanceof Matrix4) {
        this.load(m);
      }
    }
  }

  static fromJSON(json: any) {
    const mat = new Matrix4();
    mat.load(json.items);
    mat.isPersp = json.isPersp;
    return mat;
  }

  copy() {
    return this.clone();
  }

  clone() {
    return new Matrix4(this);
  }

  addToHashDigest(hash: util.HashDigest) {
    const m = this.$matrix;

    hash.add(m.m11);
    hash.add(m.m12);
    hash.add(m.m13);
    hash.add(m.m14);

    hash.add(m.m21);
    hash.add(m.m22);
    hash.add(m.m23);
    hash.add(m.m24);

    hash.add(m.m31);
    hash.add(m.m32);
    hash.add(m.m33);
    hash.add(m.m34);

    hash.add(m.m41);
    hash.add(m.m42);
    hash.add(m.m43);
    hash.add(m.m44);

    return this;
  }

  equals(m: this) {
    const m1 = this.$matrix;
    const m2 = m.$matrix;

    let ok = true;

    ok = ok && m1.m11 === m2.m11;
    ok = ok && m1.m12 === m2.m12;
    ok = ok && m1.m13 === m2.m13;
    ok = ok && m1.m14 === m2.m14;

    ok = ok && m1.m21 === m2.m21;
    ok = ok && m1.m22 === m2.m22;
    ok = ok && m1.m23 === m2.m23;
    ok = ok && m1.m24 === m2.m24;

    ok = ok && m1.m31 === m2.m31;
    ok = ok && m1.m32 === m2.m32;
    ok = ok && m1.m33 === m2.m33;
    ok = ok && m1.m34 === m2.m34;

    ok = ok && m1.m41 === m2.m41;
    ok = ok && m1.m42 === m2.m42;
    ok = ok && m1.m43 === m2.m43;
    ok = ok && m1.m44 === m2.m44;

    return ok;
  }

  loadColumn(i: number, vec: IVector4 | number[]) {
    const m = this.$matrix;
    const have4 = vec.length > 3;

    switch (i) {
      case 0:
        m.m11 = vec[0];
        m.m21 = vec[1];
        m.m31 = vec[2];
        if (have4) {
          m.m41 = vec[3];
        }
        break;
      case 1:
        m.m12 = vec[0];
        m.m22 = vec[1];
        m.m32 = vec[2];
        if (have4) {
          m.m42 = vec[3];
        }
        break;
      case 2:
        m.m13 = vec[0];
        m.m23 = vec[1];
        m.m33 = vec[2];
        if (have4) {
          m.m43 = vec[3];
        }
        break;
      case 3:
        m.m14 = vec[0];
        m.m24 = vec[1];
        m.m34 = vec[2];
        if (have4) {
          m.m44 = vec[3];
        }
        break;
    }

    return this;
  }

  copyColumnTo(i: number, vec: IVector4 | number[]) {
    const m = this.$matrix;
    const have4 = vec.length > 3;

    switch (i) {
      case 0:
        vec[0] = m.m11;
        vec[1] = m.m21;
        vec[2] = m.m31;
        if (have4) {
          vec[3] = m.m41;
        }
        break;
      case 1:
        vec[0] = m.m12;
        vec[1] = m.m22;
        vec[2] = m.m32;
        if (have4) {
          vec[3] = m.m42;
        }
        break;
      case 2:
        vec[0] = m.m13;
        vec[1] = m.m23;
        vec[2] = m.m33;
        if (have4) {
          vec[3] = m.m43;
        }
        break;
      case 3:
        vec[0] = m.m14;
        vec[1] = m.m24;
        vec[2] = m.m34;
        if (have4) {
          vec[3] = m.m44;
        }
        break;
    }

    return vec;
  }

  copyColumn(i: number) {
    return this.copyColumnTo(i, new Array<number>(4));
  }

  load(b: Matrix4 | number[] | Float32Array | Float64Array) {
    if (b !== undefined && typeof b === "object") {
      let matrix;
      if (b instanceof Matrix4) {
        matrix = b.$matrix;
        this.isPersp = b.isPersp;
        this.$matrix.m11 = matrix.m11;
        this.$matrix.m12 = matrix.m12;
        this.$matrix.m13 = matrix.m13;
        this.$matrix.m14 = matrix.m14;
        this.$matrix.m21 = matrix.m21;
        this.$matrix.m22 = matrix.m22;
        this.$matrix.m23 = matrix.m23;
        this.$matrix.m24 = matrix.m24;
        this.$matrix.m31 = matrix.m31;
        this.$matrix.m32 = matrix.m32;
        this.$matrix.m33 = matrix.m33;
        this.$matrix.m34 = matrix.m34;
        this.$matrix.m41 = matrix.m41;
        this.$matrix.m42 = matrix.m42;
        this.$matrix.m43 = matrix.m43;
        this.$matrix.m44 = matrix.m44;
        return this;
      } else matrix = b;
      if ("length" in matrix && matrix.length >= 16) {
        this.$matrix.m11 = matrix[0];
        this.$matrix.m12 = matrix[1];
        this.$matrix.m13 = matrix[2];
        this.$matrix.m14 = matrix[3];
        this.$matrix.m21 = matrix[4];
        this.$matrix.m22 = matrix[5];
        this.$matrix.m23 = matrix[6];
        this.$matrix.m24 = matrix[7];
        this.$matrix.m31 = matrix[8];
        this.$matrix.m32 = matrix[9];
        this.$matrix.m33 = matrix[10];
        this.$matrix.m34 = matrix[11];
        this.$matrix.m41 = matrix[12];
        this.$matrix.m42 = matrix[13];
        this.$matrix.m43 = matrix[14];
        this.$matrix.m44 = matrix[15];
        return this;
      }
    }

    this.makeIdentity();
    return this;
  }

  toJSON() {
    return { isPersp: this.isPersp, items: this.getAsArray() };
  }

  getAsArray() {
    return [
      this.$matrix.m11,
      this.$matrix.m12,
      this.$matrix.m13,
      this.$matrix.m14,
      this.$matrix.m21,
      this.$matrix.m22,
      this.$matrix.m23,
      this.$matrix.m24,
      this.$matrix.m31,
      this.$matrix.m32,
      this.$matrix.m33,
      this.$matrix.m34,
      this.$matrix.m41,
      this.$matrix.m42,
      this.$matrix.m43,
      this.$matrix.m44,
    ];
  }

  getAsFloat32Array() {
    return new Float32Array(this.getAsArray());
  }

  setUniform(
    ctx: WebGL2RenderingContext | WebGLRenderingContext,
    loc: WebGLUniformLocation,
    transpose = false
  ) {
    if (Matrix4.setUniformArray === undefined) {
      Matrix4.setUniformWebGLArray = new Float32Array(16);
      Matrix4.setUniformArray = new Array(16);
    }

    Matrix4.setUniformArray[0] = this.$matrix.m11;
    Matrix4.setUniformArray[1] = this.$matrix.m12;
    Matrix4.setUniformArray[2] = this.$matrix.m13;
    Matrix4.setUniformArray[3] = this.$matrix.m14;
    Matrix4.setUniformArray[4] = this.$matrix.m21;
    Matrix4.setUniformArray[5] = this.$matrix.m22;
    Matrix4.setUniformArray[6] = this.$matrix.m23;
    Matrix4.setUniformArray[7] = this.$matrix.m24;
    Matrix4.setUniformArray[8] = this.$matrix.m31;
    Matrix4.setUniformArray[9] = this.$matrix.m32;
    Matrix4.setUniformArray[10] = this.$matrix.m33;
    Matrix4.setUniformArray[11] = this.$matrix.m34;
    Matrix4.setUniformArray[12] = this.$matrix.m41;
    Matrix4.setUniformArray[13] = this.$matrix.m42;
    Matrix4.setUniformArray[14] = this.$matrix.m43;
    Matrix4.setUniformArray[15] = this.$matrix.m44;

    Matrix4.setUniformWebGLArray!.set(Matrix4.setUniformArray);

    ctx.uniformMatrix4fv(loc, transpose, Matrix4.setUniformWebGLArray!);
    return this;
  }

  makeIdentity() {
    this.$matrix.m11 = 1;
    this.$matrix.m12 = 0;
    this.$matrix.m13 = 0;
    this.$matrix.m14 = 0;
    this.$matrix.m21 = 0;
    this.$matrix.m22 = 1;
    this.$matrix.m23 = 0;
    this.$matrix.m24 = 0;
    this.$matrix.m31 = 0;
    this.$matrix.m32 = 0;
    this.$matrix.m33 = 1;
    this.$matrix.m34 = 0;
    this.$matrix.m41 = 0;
    this.$matrix.m42 = 0;
    this.$matrix.m43 = 0;
    this.$matrix.m44 = 1;

    //drop isPersp
    this.isPersp = false;

    return this;
  }

  transpose() {
    let tmp = this.$matrix.m12;
    this.$matrix.m12 = this.$matrix.m21;
    this.$matrix.m21 = tmp;
    tmp = this.$matrix.m13;
    this.$matrix.m13 = this.$matrix.m31;
    this.$matrix.m31 = tmp;
    tmp = this.$matrix.m14;
    this.$matrix.m14 = this.$matrix.m41;
    this.$matrix.m41 = tmp;
    tmp = this.$matrix.m23;
    this.$matrix.m23 = this.$matrix.m32;
    this.$matrix.m32 = tmp;
    tmp = this.$matrix.m24;
    this.$matrix.m24 = this.$matrix.m42;
    this.$matrix.m42 = tmp;
    tmp = this.$matrix.m34;
    this.$matrix.m34 = this.$matrix.m43;
    this.$matrix.m43 = tmp;

    return this;
  }

  determinant() {
    return this._determinant4x4();
  }

  invert() {
    const det = this._determinant4x4();

    if (Math.abs(det) < 1e-8) return null;

    this._makeAdjoint();

    this.$matrix.m11 /= det;
    this.$matrix.m12 /= det;
    this.$matrix.m13 /= det;
    this.$matrix.m14 /= det;
    this.$matrix.m21 /= det;
    this.$matrix.m22 /= det;
    this.$matrix.m23 /= det;
    this.$matrix.m24 /= det;
    this.$matrix.m31 /= det;
    this.$matrix.m32 /= det;
    this.$matrix.m33 /= det;
    this.$matrix.m34 /= det;
    this.$matrix.m41 /= det;
    this.$matrix.m42 /= det;
    this.$matrix.m43 /= det;
    this.$matrix.m44 /= det;

    return this;
  }

  translate(x: number, y: number, z: number) {
    if (typeof x === "object" && "length" in x) {
      const t = x;

      x = t[0];
      y = t[1];
      z = t[2];
    }

    x = x === undefined ? 0 : x;
    y = y === undefined ? 0 : y;
    z = z === undefined ? 0 : z;

    const matrix = temp_mats.next().makeIdentity();

    matrix.$matrix.m41 = x;
    matrix.$matrix.m42 = y;
    matrix.$matrix.m43 = z;

    this.multiply(matrix);
    return this;
  }

  preTranslate(x: number, y: number, z: number) {
    if (typeof x === "object" && "length" in x) {
      const t = x;

      x = t[0];
      y = t[1];
      z = t[2];
    }

    x = x === undefined ? 0 : x;
    y = y === undefined ? 0 : y;
    z = z === undefined ? 0 : z;

    const matrix = temp_mats.next().makeIdentity();

    matrix.$matrix.m41 = x;
    matrix.$matrix.m42 = y;
    matrix.$matrix.m43 = z;

    this.preMultiply(matrix);
    return this;
  }

  scale(x: number | any, y: number, z: number, w = 1.0) {
    if (typeof x === "object" && "length" in x) {
      const t = x;
      x = t[0];
      y = t[1];
      z = t[2];
    } else {
      if (x === undefined) x = 1;

      if (z === undefined) {
        if (y === undefined) {
          y = x;
          z = x;
        } else {
          z = x;
        }
      } else if (y === undefined) {
        y = x;
      }
    }

    const matrix = temp_mats.next().makeIdentity();
    matrix.$matrix.m11 = x;
    matrix.$matrix.m22 = y;
    matrix.$matrix.m33 = z;
    matrix.$matrix.m44 = w;
    this.multiply(matrix);
    return this;
  }

  preScale(x: number, y: number, z: number, w = 1.0) {
    const mat = temp_mats.next().makeIdentity();
    mat.scale(x, y, z, w);

    this.preMultiply(mat);
    return this;
  }

  /*
  on factor;
  off period;

  c1 := cx; comment: cos(thx);
  s1 := sx; comment: sin(thx);

  c2 := cy; comment: cos(thy);
  s2 := sy; comment: sin(thy);

  c3 := cz; comment: cos(thz);
  s3 := sz; comment: sin(thz);

  cx := cos(thx);
  sx := sin(thx);
  cy := cos(thy);
  sy := sin(thy);
  cz := cos(thz);
  sz := sin(thz);

  imat := mat((1, 0, 0, 0),
              (0, 1, 0, 0),
              (0, 0, 1, 0),
              (0, 0, 0, 1));

  xmat :=mat((1,  0,  0,  0),
             (0, c1, -s1, 0),
             (0, s1,  c1, 0),
             (0,  0,  0,  0));

  ymat :=mat((c2, 0, s2, 0),
             (0,  1,  0,  0),
             (-s2, 0,  c2, 0),
             (0,  0,  0,  0));

  zmat :=mat(( c3, -s3, 0, 0),
             (s3, c3, 0, 0),
             ( 0,  0,  1, 0),
             ( 0,  0,  0, 0));

  mmat := mat((m11, m21, m31, 0),
              (m12, m22, m32, 0),
              (m13, m23, m33, 0),
              (0,   0,   0,   0));

  fmat := zmat * ymat * xmat;

  f1 := m11**2 + m12**2 + m13**2 - 1.0;
  f2 := m21**2 + m22**2 + m23**2 - 1.0;
  f3 := m31**2 + m32**2 + m33**2 - 1.0;

  tmat := fmat * mmat;
  f1 := tmat(1, 1) - 1.0;
  f2 := tmat(2, 2) - 1.0;
  f3 := tmat(3, 3) - 1.0;

  operator myasin;

  fthy := asin(mmat(3, 1));
  f1 := mmat(3,1)**2 + mmat(2,1)**2 + mmat(1,1)**2 = 1.0;

  fmat2 := sub(thy=fthy, fmat);

  fmat3 := fmat2 * (tp mmat);
  ffz := solve(fmat2(1, 1) - m11, thz);
  ffx := solve(fmat2(3, 3) - m33, thx);

  fthz := part(ffz, 1, 2);
  fthx := part(ffx, 1, 2);

  sub(thx=fthx, thy=fthy, thz=fthz, fmat);

(cos(thy)*cos(thz),         cos(thx)*sin(thz)-cos(thz)*sin(thx)*sin(thy),  -(cos(thx)*cos(thz)*sin(thy)+sin(thx)*sin(thz)), 0),

(-cos(thy)*sin(thz),        cos(thx)*cos(thz) + sin(thx)*sin(thy)*sin(thz),  cos(thx)*sin(thy)*sin(thz)-cos(thz)*sin(thx), 0),

(sin(thy),                  cos(thy)*sin(thx),                               cos(thx)*cos(thy),  0),

    (0,0,0,1))

  */

  euler_rotate_order(x: number, y: number, z: number, order = EulerOrders.XYZ) {
    if (y === undefined) {
      y = 0.0;
    }
    if (z === undefined) {
      z = 0.0;
    }

    x = -x;
    y = -y;
    z = -z;

    const xmat = euler_rotate_mats.next().makeIdentity();

    let m = xmat.$matrix;

    let c = Math.cos(x);
    let s = Math.sin(x);

    m.m22 = c;
    m.m23 = s;
    m.m32 = -s;
    m.m33 = c;

    const ymat = euler_rotate_mats.next().makeIdentity();
    c = Math.cos(y);
    s = Math.sin(y);
    m = ymat.$matrix;

    m.m11 = c;
    m.m13 = -s;
    m.m31 = s;
    m.m33 = c;

    const zmat = euler_rotate_mats.next().makeIdentity();
    c = Math.cos(z);
    s = Math.sin(z);
    m = zmat.$matrix;

    m.m11 = c;
    m.m12 = s;
    m.m21 = -s;
    m.m22 = c;

    let a: Matrix4 | undefined;
    let b: Matrix4 | undefined;
    let cmat: Matrix4 | undefined;

    switch (order) {
      case EulerOrders.XYZ:
        a = xmat;
        b = ymat;
        cmat = zmat;
        break;
      case EulerOrders.XZY:
        a = xmat;
        b = zmat;
        cmat = ymat;
        break;
      case EulerOrders.YXZ:
        a = ymat;
        b = xmat;
        cmat = zmat;
        break;
      case EulerOrders.YZX:
        a = ymat;
        b = zmat;
        cmat = xmat;
        break;
      case EulerOrders.ZXY:
        a = zmat;
        b = xmat;
        cmat = ymat;
        break;
      case EulerOrders.ZYX:
        a = zmat;
        b = ymat;
        cmat = xmat;
        break;
    }

    b!.preMultiply(cmat!);
    b!.multiply(a!);
    this.preMultiply(b!);

    return this;
  }

  euler_rotate(x: number, y: number, z: number) {
    if (y === undefined) {
      y = 0.0;
    }
    if (z === undefined) {
      z = 0.0;
    }

    const xmat = euler_rotate_mats.next().makeIdentity();
    let m = xmat.$matrix;

    let c = Math.cos(x);
    let s = Math.sin(x);

    m.m22 = c;
    m.m23 = s;
    m.m32 = -s;
    m.m33 = c;

    const ymat = euler_rotate_mats.next().makeIdentity();
    c = Math.cos(y);
    s = Math.sin(y);
    m = ymat.$matrix;

    m.m11 = c;
    m.m13 = -s;
    m.m31 = s;
    m.m33 = c;

    ymat.multiply(xmat);

    const zmat = euler_rotate_mats.next().makeIdentity();
    c = Math.cos(z);
    s = Math.sin(z);
    m = zmat.$matrix;

    m.m11 = c;
    m.m12 = s;
    m.m21 = -s;
    m.m22 = c;

    zmat.multiply(ymat);

    //console.log(""+ymat);
    //this.multiply(zmat);
    this.preMultiply(zmat);

    return this;
  }

  toString() {
    let s;
    const m = this.$matrix;

    function dec(d: number) {
      let ret = d.toFixed(3);

      if (ret[0] !== "-")
        //make room for negative signs
        ret = " " + ret;
      return ret;
    }

    s = dec(m.m11) + ", " + dec(m.m12) + ", " + dec(m.m13) + ", " + dec(m.m14) + "\n";
    s += dec(m.m21) + ", " + dec(m.m22) + ", " + dec(m.m23) + ", " + dec(m.m24) + "\n";
    s += dec(m.m31) + ", " + dec(m.m32) + ", " + dec(m.m33) + ", " + dec(m.m34) + "\n";
    s += dec(m.m41) + ", " + dec(m.m42) + ", " + dec(m.m43) + ", " + dec(m.m44) + "\n";

    return s;
  }

  /**
   * Four call shapes, told apart by `arguments.length`: `rotate(angle)` turns
   * about +Z, `rotate(x, y, z)` reads its arguments as euler angles,
   * `rotate(angle, axis)` takes the axis as one vector, and
   * `rotate(angle, x, y, z)` takes it as three components.
   */
  rotate(angle: number): this;
  rotate(x: number, y: number, z: number): void;
  rotate(angle: number, axis: IBaseVector<3> | number[]): this;
  rotate(angle: number, x: number, y: number, z: number): this;
  rotate(
    angle: number,
    _x?: number | IBaseVector<3> | number[],
    _y?: number,
    _z?: number
  ): this | undefined {
    let x = 0;
    let y = 0;
    let z: number;

    if (typeof _x === "object" && _x !== null && "length" in _x) {
      x = _x[0] ?? 0;
      y = _x[1] ?? 0;
      z = _x[2] ?? 0;
    } else if (arguments.length === 1) {
      z = 1;
    } else if (arguments.length === 3) {
      this.rotate(angle, 1, 0, 0);
      this.rotate(typeof _x === "number" ? _x : 0, 0, 1, 0);
      this.rotate(_y ?? 0, 0, 0, 1);
      return;
    } else {
      x = typeof _x === "number" ? _x : 0;
      y = _y ?? 0;
      z = _z ?? 0;
    }

    angle /= 2;
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);
    const sinA2 = sinA * sinA;
    const len = Math.sqrt(x * x + y * y + z * z);

    if (len === 0) {
      x = 0;
      y = 0;
      z = 1;
    } else if (len !== 1) {
      x /= len;
      y /= len;
      z /= len;
    }

    const mat = temp_mats.next().makeIdentity();

    if (x === 1 && y === 0 && z === 0) {
      mat.$matrix.m11 = 1;
      mat.$matrix.m12 = 0;
      mat.$matrix.m13 = 0;
      mat.$matrix.m21 = 0;
      mat.$matrix.m22 = 1 - 2 * sinA2;
      mat.$matrix.m23 = 2 * sinA * cosA;
      mat.$matrix.m31 = 0;
      mat.$matrix.m32 = -2 * sinA * cosA;
      mat.$matrix.m33 = 1 - 2 * sinA2;
      mat.$matrix.m14 = mat.$matrix.m24 = mat.$matrix.m34 = 0;
      mat.$matrix.m41 = mat.$matrix.m42 = mat.$matrix.m43 = 0;
      mat.$matrix.m44 = 1;
    } else if (x === 0 && y === 1 && z === 0) {
      mat.$matrix.m11 = 1 - 2 * sinA2;
      mat.$matrix.m12 = 0;
      mat.$matrix.m13 = -2 * sinA * cosA;
      mat.$matrix.m21 = 0;
      mat.$matrix.m22 = 1;
      mat.$matrix.m23 = 0;
      mat.$matrix.m31 = 2 * sinA * cosA;
      mat.$matrix.m32 = 0;
      mat.$matrix.m33 = 1 - 2 * sinA2;
      mat.$matrix.m14 = mat.$matrix.m24 = mat.$matrix.m34 = 0;
      mat.$matrix.m41 = mat.$matrix.m42 = mat.$matrix.m43 = 0;
      mat.$matrix.m44 = 1;
    } else if (x === 0 && y === 0 && z === 1) {
      mat.$matrix.m11 = 1 - 2 * sinA2;
      mat.$matrix.m12 = 2 * sinA * cosA;
      mat.$matrix.m13 = 0;
      mat.$matrix.m21 = -2 * sinA * cosA;
      mat.$matrix.m22 = 1 - 2 * sinA2;
      mat.$matrix.m23 = 0;
      mat.$matrix.m31 = 0;
      mat.$matrix.m32 = 0;
      mat.$matrix.m33 = 1;
      mat.$matrix.m14 = mat.$matrix.m24 = mat.$matrix.m34 = 0;
      mat.$matrix.m41 = mat.$matrix.m42 = mat.$matrix.m43 = 0;
      mat.$matrix.m44 = 1;
    } else {
      const x2 = x * x;
      const y2 = y * y;
      const z2 = z * z;
      mat.$matrix.m11 = 1 - 2 * (y2 + z2) * sinA2;
      mat.$matrix.m12 = 2 * (x * y * sinA2 + z * sinA * cosA);
      mat.$matrix.m13 = 2 * (x * z * sinA2 - y * sinA * cosA);
      mat.$matrix.m21 = 2 * (y * x * sinA2 - z * sinA * cosA);
      mat.$matrix.m22 = 1 - 2 * (z2 + x2) * sinA2;
      mat.$matrix.m23 = 2 * (y * z * sinA2 + x * sinA * cosA);
      mat.$matrix.m31 = 2 * (z * x * sinA2 + y * sinA * cosA);
      mat.$matrix.m32 = 2 * (z * y * sinA2 - x * sinA * cosA);
      mat.$matrix.m33 = 1 - 2 * (x2 + y2) * sinA2;
      mat.$matrix.m14 = mat.$matrix.m24 = mat.$matrix.m34 = 0;
      mat.$matrix.m41 = mat.$matrix.m42 = mat.$matrix.m43 = 0;
      mat.$matrix.m44 = 1;
    }
    this.multiply(mat);

    return this;
  }

  normalize() {
    const m = this.$matrix;

    const v1 = new Vector4([m.m11, m.m12, m.m13, m.m14]);
    const v2 = new Vector4([m.m21, m.m22, m.m23, m.m24]);
    const v3 = new Vector4([m.m31, m.m32, m.m33, m.m34]);
    const v4 = new Vector4([m.m41, m.m42, m.m43, m.m44]);

    v1.normalize();
    v2.normalize();
    v3.normalize();

    const flat = [
      v1[0],
      v1[1],
      v1[2],
      v1[3],

      v2[0],
      v2[1],
      v2[2],
      v2[3],

      v3[0],
      v3[1],
      v3[2],
      v3[3],

      v4[0],
      v4[1],
      v4[2],
      v4[3],
    ];
    this.load(flat);

    return this;
  }

  clearTranslation(set_w_to_one = false) {
    const m = this.$matrix;

    m.m41 = m.m42 = m.m43 = 0.0;

    if (set_w_to_one) {
      m.m44 = 1.0;
    }

    return this;
  }

  setTranslation(x: number | any, y: number, z: number, resetW = true) {
    if (typeof x === "object") {
      y = x[1];
      z = x[2];
      x = x[0];
    }

    const m = this.$matrix;

    m.m41 = x;
    m.m42 = y;
    m.m43 = z;

    if (resetW) {
      m.m44 = 1.0;
    }

    return this;
  }

  //this is really like the lookAt method, isn't it.
  makeNormalMatrix(normal: Vector3, up?: Vector3) {
    if (normal === undefined) {
      throw new Error("normal cannot be undefined");
    }

    const n = makenormalcache.next().load(normal).normalize();

    if (up === undefined) {
      up = makenormalcache.next().zero();

      if (Math.abs(n[2]) > 0.95) {
        up[1] = 1.0;
      } else {
        up[2] = 1.0;
      }
    }

    up = makenormalcache.next().load(up);

    up.normalize();

    if (up.dot(normal) > 0.99) {
      this.makeIdentity();
      return this;
    } else if (up.dot(normal) < -0.99) {
      this.makeIdentity();
      this.scale(1.0, 1.0, -1.0);
      return this;
    }

    const x = makenormalcache.next();
    const y = makenormalcache.next();

    x.load(n).cross(up).normalize();
    y.load(x).cross(n).normalize();
    //y.negate();

    this.makeIdentity();
    const m = this.$matrix;

    m.m11 = x[0];
    m.m12 = x[1];
    m.m13 = x[2];

    m.m21 = y[0];
    m.m22 = y[1];
    m.m23 = y[2];

    m.m31 = n[0];
    m.m32 = n[1];
    m.m33 = n[2];
    m.m44 = 1.0;

    return this;
  }

  preMultiply(mat: this | Matrix4) {
    preMultTemp.load(mat);
    preMultTemp.multiply(this);

    this.load(preMultTemp);

    return this;
  }

  multiply(mat: this | Matrix4) {
    const mm = this.$matrix;
    const mm2 = mat.$matrix;

    const m11 = mm2.m11 * mm.m11 + mm2.m12 * mm.m21 + mm2.m13 * mm.m31 + mm2.m14 * mm.m41;
    const m12 = mm2.m11 * mm.m12 + mm2.m12 * mm.m22 + mm2.m13 * mm.m32 + mm2.m14 * mm.m42;
    const m13 = mm2.m11 * mm.m13 + mm2.m12 * mm.m23 + mm2.m13 * mm.m33 + mm2.m14 * mm.m43;
    const m14 = mm2.m11 * mm.m14 + mm2.m12 * mm.m24 + mm2.m13 * mm.m34 + mm2.m14 * mm.m44;
    const m21 = mm2.m21 * mm.m11 + mm2.m22 * mm.m21 + mm2.m23 * mm.m31 + mm2.m24 * mm.m41;
    const m22 = mm2.m21 * mm.m12 + mm2.m22 * mm.m22 + mm2.m23 * mm.m32 + mm2.m24 * mm.m42;
    const m23 = mm2.m21 * mm.m13 + mm2.m22 * mm.m23 + mm2.m23 * mm.m33 + mm2.m24 * mm.m43;
    const m24 = mm2.m21 * mm.m14 + mm2.m22 * mm.m24 + mm2.m23 * mm.m34 + mm2.m24 * mm.m44;
    const m31 = mm2.m31 * mm.m11 + mm2.m32 * mm.m21 + mm2.m33 * mm.m31 + mm2.m34 * mm.m41;
    const m32 = mm2.m31 * mm.m12 + mm2.m32 * mm.m22 + mm2.m33 * mm.m32 + mm2.m34 * mm.m42;
    const m33 = mm2.m31 * mm.m13 + mm2.m32 * mm.m23 + mm2.m33 * mm.m33 + mm2.m34 * mm.m43;
    const m34 = mm2.m31 * mm.m14 + mm2.m32 * mm.m24 + mm2.m33 * mm.m34 + mm2.m34 * mm.m44;
    const m41 = mm2.m41 * mm.m11 + mm2.m42 * mm.m21 + mm2.m43 * mm.m31 + mm2.m44 * mm.m41;
    const m42 = mm2.m41 * mm.m12 + mm2.m42 * mm.m22 + mm2.m43 * mm.m32 + mm2.m44 * mm.m42;
    const m43 = mm2.m41 * mm.m13 + mm2.m42 * mm.m23 + mm2.m43 * mm.m33 + mm2.m44 * mm.m43;
    const m44 = mm2.m41 * mm.m14 + mm2.m42 * mm.m24 + mm2.m43 * mm.m34 + mm2.m44 * mm.m44;

    mm.m11 = m11;
    mm.m12 = m12;
    mm.m13 = m13;
    mm.m14 = m14;
    mm.m21 = m21;
    mm.m22 = m22;
    mm.m23 = m23;
    mm.m24 = m24;
    mm.m31 = m31;
    mm.m32 = m32;
    mm.m33 = m33;
    mm.m34 = m34;
    mm.m41 = m41;
    mm.m42 = m42;
    mm.m43 = m43;
    mm.m44 = m44;

    return this;
  }

  divide(divisor: number) {
    this.$matrix.m11 /= divisor;
    this.$matrix.m12 /= divisor;
    this.$matrix.m13 /= divisor;
    this.$matrix.m14 /= divisor;
    this.$matrix.m21 /= divisor;
    this.$matrix.m22 /= divisor;
    this.$matrix.m23 /= divisor;
    this.$matrix.m24 /= divisor;
    this.$matrix.m31 /= divisor;
    this.$matrix.m32 /= divisor;
    this.$matrix.m33 /= divisor;
    this.$matrix.m34 /= divisor;
    this.$matrix.m41 /= divisor;
    this.$matrix.m42 /= divisor;
    this.$matrix.m43 /= divisor;
    this.$matrix.m44 /= divisor;

    return this;
  }

  ortho(left: number, right: number, bottom: number, top: number, near: number, far: number) {
    console.warn("Matrix4.ortho() is deprecated, use .orthographic() instead");

    const tx = (left + right) / (left - right);
    const ty = (top + bottom) / (top - bottom);
    const tz = (far + near) / (far - near);
    const matrix = temp_mats.next().makeIdentity();

    matrix.$matrix.m11 = 2 / (left - right);
    matrix.$matrix.m12 = 0;
    matrix.$matrix.m13 = 0;
    matrix.$matrix.m14 = 0;
    matrix.$matrix.m21 = 0;
    matrix.$matrix.m22 = 2 / (top - bottom);
    matrix.$matrix.m23 = 0;
    matrix.$matrix.m24 = 0;
    matrix.$matrix.m31 = 0;
    matrix.$matrix.m32 = 0;
    matrix.$matrix.m33 = -2 / (far - near);
    matrix.$matrix.m34 = 0;
    matrix.$matrix.m41 = tx;
    matrix.$matrix.m42 = ty;
    matrix.$matrix.m43 = tz;
    matrix.$matrix.m44 = 1;

    this.multiply(matrix as this);

    return this;
  }

  frustum(left: number, right: number, bottom: number, top: number, near: number, far: number) {
    const matrix = temp_mats.next().makeIdentity();

    const A = (right + left) / (right - left);
    const B = (top + bottom) / (top - bottom);
    const C = -(far + near) / (far - near);
    const D = -(2 * far * near) / (far - near);

    matrix.$matrix.m11 = (2 * near) / (right - left);
    matrix.$matrix.m12 = 0;
    matrix.$matrix.m13 = 0;
    matrix.$matrix.m14 = 0;
    matrix.$matrix.m21 = 0;
    matrix.$matrix.m22 = (2 * near) / (top - bottom);
    matrix.$matrix.m23 = 0;
    matrix.$matrix.m24 = 0;
    matrix.$matrix.m31 = A;
    matrix.$matrix.m32 = B;
    matrix.$matrix.m33 = C;
    matrix.$matrix.m34 = -1;
    matrix.$matrix.m41 = 0;
    matrix.$matrix.m42 = 0;
    matrix.$matrix.m43 = D;
    matrix.$matrix.m44 = 0;

    this.isPersp = true;
    this.multiply(matrix as this);

    return this;
  }

  orthographic(scale: number, aspect: number, near: number, far: number) {
    const mat = temp_mats.next().makeIdentity();

    const zscale = far - near;

    mat.scale(2.0 / aspect, 2.0, -1.0 / scale / zscale, 1.0 / scale);
    mat.translate(0.0, 0.0, 0.5 * zscale - near);

    this.isPersp = true; //we still make use of auto homogenous divide in BaseVector.multVecMatrix
    this.multiply(mat as this);

    return mat;
  }

  perspective(fovy: number, aspect: number, zNear: number, zFar: number) {
    const top = Math.tan((fovy * Math.PI) / 360) * zNear;
    const bottom = -top;
    const left = aspect * bottom;
    const right = aspect * top;

    this.frustum(left, right, bottom, top, zNear, zFar);

    return this;
  }

  lookat(pos: Vector3, target: Vector3, up: Vector3) {
    const matrix = lookat_cache_ms.next();
    matrix.makeIdentity();

    const vec = lookat_cache_vs3.next().load(pos).sub(target);
    vec.normalize();

    const zvec = vec;
    const yvec = lookat_cache_vs3.next().load(up).normalize();
    const xvec = lookat_cache_vs3.next().load(yvec).cross(zvec).normalize();

    const mm = matrix.$matrix;

    mm.m11 = xvec[0];
    mm.m12 = yvec[0];
    mm.m13 = zvec[0];
    mm.m14 = 0;
    mm.m21 = xvec[1];
    mm.m22 = yvec[1];
    mm.m23 = zvec[1];
    mm.m24 = 0;
    mm.m31 = xvec[2];
    mm.m32 = yvec[2];
    mm.m33 = zvec[2];

    //*
    mm.m11 = xvec[0];
    mm.m12 = xvec[1];
    mm.m13 = xvec[2];
    mm.m14 = 0;
    mm.m21 = yvec[0];
    mm.m22 = yvec[1];
    mm.m23 = yvec[2];
    mm.m24 = 0;
    mm.m31 = zvec[0];
    mm.m32 = zvec[1];
    mm.m33 = zvec[2];
    mm.m34 = 0;
    mm.m41 = pos[0];
    mm.m42 = pos[1];
    mm.m43 = pos[2];
    mm.m44 = 1;
    //*/

    this.multiply(matrix as this);

    return this;
  }

  makeRotationOnly() {
    const m = this.$matrix;

    m.m41 = m.m42 = m.m43 = 0.0;
    m.m44 = 1.0;

    const l1 = Math.sqrt(m.m11 * m.m11 + m.m12 * m.m12 + m.m13 * m.m13);
    const l2 = Math.sqrt(m.m21 * m.m21 + m.m22 * m.m22 + m.m23 * m.m23);
    const l3 = Math.sqrt(m.m31 * m.m31 + m.m32 * m.m32 + m.m33 * m.m33);

    if (l1) {
      m.m11 /= l1;
      m.m12 /= l1;
      m.m13 /= l1;
    }

    if (l2) {
      m.m21 /= l2;
      m.m22 /= l2;
      m.m23 /= l2;
    }

    if (l3) {
      m.m31 /= l3;
      m.m32 /= l3;
      m.m33 /= l3;
    }

    return this;
  }

  getAsVecs(): Vector4[] {
    return [
      new Vector4().loadXYZW(
        this.$matrix.m11,
        this.$matrix.m12,
        this.$matrix.m13,
        this.$matrix.m14
      ),
      new Vector4().loadXYZW(
        this.$matrix.m21,
        this.$matrix.m22,
        this.$matrix.m23,
        this.$matrix.m24
      ),
      new Vector4().loadXYZW(
        this.$matrix.m31,
        this.$matrix.m32,
        this.$matrix.m33,
        this.$matrix.m34
      ),
      new Vector4().loadXYZW(
        this.$matrix.m41,
        this.$matrix.m42,
        this.$matrix.m43,
        this.$matrix.m44
      ),
    ];
  }

  loadFromVecs(vecs: Vector4[]) {
    const m = this.$matrix;
    m.m11 = vecs[0][0];
    m.m12 = vecs[0][1];
    m.m13 = vecs[0][2];
    m.m14 = vecs[0][3];

    m.m21 = vecs[1][0];
    m.m22 = vecs[1][1];
    m.m23 = vecs[1][2];
    m.m24 = vecs[1][3];

    m.m31 = vecs[2][0];
    m.m32 = vecs[2][1];
    m.m33 = vecs[2][2];
    m.m34 = vecs[2][3];

    m.m41 = vecs[3][0];
    m.m42 = vecs[3][1];
    m.m43 = vecs[3][2];
    m.m44 = vecs[3][3];
    return this;
  }

  alignAxis(axis: number, vec_: number[] | IVector3) {
    const vec = new Vector4().load3(vec_);
    vec.normalize();

    const mat = this;
    const m = mat.$matrix;

    const mat2 = new Matrix4(mat);
    const loc = new Vector3();
    const scale = new Vector3();
    const rot = new Vector3();

    //we don't use rot
    mat2.decompose(loc, rot, scale);
    mat2.makeRotationOnly();

    const axes = mat2.getAsVecs();

    const axis2 = (axis + 1) % 3;
    const axis3 = (axis + 2) % 3;

    axes[axis].load(vec);
    axes[axis2].cross(axes[axis]).cross(axes[axis]);
    axes[axis3].load(axes[axis]).cross(axes[axis2]);

    axes[0][3] = 1.0;
    axes[1][3] = 1.0;
    axes[2][3] = 1.0;

    axes[0].normalize();
    axes[1].normalize();
    axes[2].normalize();

    this.loadFromVecs(axes);
    this.scale(scale[0], scale[1], scale[2]);

    m.m41 = loc[0];
    m.m42 = loc[1];
    m.m43 = loc[2];

    return this;
  }

  decompose(
    _translate: any,
    _rotate?: any,
    _scale?: any,
    _skew?: any,
    _perspective?: any,
    order = EulerOrders.XYZ
  ) {
    if (this.$matrix.m44 === 0) return false;

    const mat = temp_mats.next().load(this);
    let m = mat.$matrix;

    const t = _translate;
    const r = _rotate;
    const s = _scale;
    if (t) {
      t[0] = m.m41;
      t[1] = m.m42;
      t[2] = m.m43;
    }

    const l1 = Math.sqrt(m.m11 * m.m11 + m.m12 * m.m12 + m.m13 * m.m13);
    const l2 = Math.sqrt(m.m21 * m.m21 + m.m22 * m.m22 + m.m23 * m.m23);
    const l3 = Math.sqrt(m.m31 * m.m31 + m.m32 * m.m32 + m.m33 * m.m33);

    if (l1) {
      m.m11 /= l1;
      m.m12 /= l1;
      m.m13 /= l1;
    }
    if (l2) {
      m.m21 /= l2;
      m.m22 /= l2;
      m.m23 /= l2;
    }
    if (l3) {
      m.m31 /= l3;
      m.m32 /= l3;
      m.m33 /= l3;
    }

    if (s) {
      s[0] = l1;
      s[1] = l2;
      s[2] = l3;
    }

    if (r) {
      //THREE.js code
      const clamp = myclamp;

      const rmat = temp_mats.next().load(this);
      rmat.normalize();

      m = rmat.$matrix;

      // assumes the upper 3x3 of m is a pure rotation matrix (i.e, unscaled)

      const m11 = m.m11;
      const m12 = m.m12;
      const m13 = m.m13;
      const m21 = m.m21;
      const m22 = m.m22;
      const m23 = m.m23;
      const m31 = m.m31;
      const m32 = m.m32;
      const m33 = m.m33;
      //let m41 = m.m41, m42 = m.m42, m43 = m.m43, m44 = m.m44;

      if (order === EulerOrders.XYZ) {
        r[1] = Math.asin(clamp(m13, -1, 1));

        if (Math.abs(m13) < 0.9999999) {
          r[0] = Math.atan2(-m23, m33);
          r[2] = Math.atan2(-m12, m11);
        } else {
          r[0] = Math.atan2(m32, m22);
          r[2] = 0;
        }
      } else if (order === EulerOrders.YXZ) {
        r[0] = Math.asin(-clamp(m23, -1, 1));

        if (Math.abs(m23) < 0.9999999) {
          r[1] = Math.atan2(m13, m33);
          r[2] = Math.atan2(m21, m22);
        } else {
          r[1] = Math.atan2(-m31, m11);
          r[2] = 0;
        }
      } else if (order === EulerOrders.ZXY) {
        r[0] = Math.asin(clamp(m32, -1, 1));

        if (Math.abs(m32) < 0.9999999) {
          r[1] = Math.atan2(-m31, m33);
          r[2] = Math.atan2(-m12, m22);
        } else {
          r[1] = 0;
          r[2] = Math.atan2(m21, m11);
        }
      } else if (order === EulerOrders.ZYX) {
        r[1] = Math.asin(-clamp(m31, -1, 1));

        if (Math.abs(m31) < 0.9999999) {
          r[0] = Math.atan2(m32, m33);
          r[2] = Math.atan2(m21, m11);
        } else {
          r[0] = 0;
          r[2] = Math.atan2(-m12, m22);
        }
      } else if (order === EulerOrders.YZX) {
        r[2] = Math.asin(clamp(m21, -1, 1));

        if (Math.abs(m21) < 0.9999999) {
          r[0] = Math.atan2(-m23, m22);
          r[1] = Math.atan2(-m31, m11);
        } else {
          r[0] = 0;
          r[1] = Math.atan2(m13, m33);
        }
      } else if (order === EulerOrders.XZY) {
        r[2] = Math.asin(-clamp(m12, -1, 1));

        if (Math.abs(m12) < 0.9999999) {
          r[0] = Math.atan2(m32, m22);
          r[1] = Math.atan2(m13, m11);
        } else {
          r[0] = Math.atan2(-m23, m33);
          r[1] = 0;
        }
      } else {
        console.warn("unsupported euler order:", order);
      }
      //r[0] = Math.atan2(m.m23, m.m33);
      //r[1] = Math.atan2(-m.m13, Math.sqrt(m.m23*m.m23 + m.m33*m.m33));
      //r[2] = Math.atan2(m.m12, m.m11);
    }
  }

  _determinant2x2(a: number, b: number, c: number, d: number) {
    return a * d - b * c;
  }

  _determinant3x3(
    a1: number,
    a2: number,
    a3: number,
    b1: number,
    b2: number,
    b3: number,
    c1: number,
    c2: number,
    c3: number
  ) {
    return (
      a1 * this._determinant2x2(b2, b3, c2, c3) -
      b1 * this._determinant2x2(a2, a3, c2, c3) +
      c1 * this._determinant2x2(a2, a3, b2, b3)
    );
  }

  _determinant4x4() {
    const a1 = this.$matrix.m11;
    const b1 = this.$matrix.m12;
    const c1 = this.$matrix.m13;
    const d1 = this.$matrix.m14;
    const a2 = this.$matrix.m21;
    const b2 = this.$matrix.m22;
    const c2 = this.$matrix.m23;
    const d2 = this.$matrix.m24;
    const a3 = this.$matrix.m31;
    const b3 = this.$matrix.m32;
    const c3 = this.$matrix.m33;
    const d3 = this.$matrix.m34;
    const a4 = this.$matrix.m41;
    const b4 = this.$matrix.m42;
    const c4 = this.$matrix.m43;
    const d4 = this.$matrix.m44;
    return (
      a1 * this._determinant3x3(b2, b3, b4, c2, c3, c4, d2, d3, d4) -
      b1 * this._determinant3x3(a2, a3, a4, c2, c3, c4, d2, d3, d4) +
      c1 * this._determinant3x3(a2, a3, a4, b2, b3, b4, d2, d3, d4) -
      d1 * this._determinant3x3(a2, a3, a4, b2, b3, b4, c2, c3, c4)
    );
  }

  _makeAdjoint() {
    const a1 = this.$matrix.m11;
    const b1 = this.$matrix.m12;
    const c1 = this.$matrix.m13;
    const d1 = this.$matrix.m14;
    const a2 = this.$matrix.m21;
    const b2 = this.$matrix.m22;
    const c2 = this.$matrix.m23;
    const d2 = this.$matrix.m24;
    const a3 = this.$matrix.m31;
    const b3 = this.$matrix.m32;
    const c3 = this.$matrix.m33;
    const d3 = this.$matrix.m34;
    const a4 = this.$matrix.m41;
    const b4 = this.$matrix.m42;
    const c4 = this.$matrix.m43;
    const d4 = this.$matrix.m44;

    this.$matrix.m11 = this._determinant3x3(b2, b3, b4, c2, c3, c4, d2, d3, d4);
    this.$matrix.m21 = -this._determinant3x3(a2, a3, a4, c2, c3, c4, d2, d3, d4);
    this.$matrix.m31 = this._determinant3x3(a2, a3, a4, b2, b3, b4, d2, d3, d4);
    this.$matrix.m41 = -this._determinant3x3(a2, a3, a4, b2, b3, b4, c2, c3, c4);
    this.$matrix.m12 = -this._determinant3x3(b1, b3, b4, c1, c3, c4, d1, d3, d4);
    this.$matrix.m22 = this._determinant3x3(a1, a3, a4, c1, c3, c4, d1, d3, d4);
    this.$matrix.m32 = -this._determinant3x3(a1, a3, a4, b1, b3, b4, d1, d3, d4);
    this.$matrix.m42 = this._determinant3x3(a1, a3, a4, b1, b3, b4, c1, c3, c4);
    this.$matrix.m13 = this._determinant3x3(b1, b2, b4, c1, c2, c4, d1, d2, d4);
    this.$matrix.m23 = -this._determinant3x3(a1, a2, a4, c1, c2, c4, d1, d2, d4);
    this.$matrix.m33 = this._determinant3x3(a1, a2, a4, b1, b2, b4, d1, d2, d4);
    this.$matrix.m43 = -this._determinant3x3(a1, a2, a4, b1, b2, b4, c1, c2, c4);
    this.$matrix.m14 = -this._determinant3x3(b1, b2, b3, c1, c2, c3, d1, d2, d3);
    this.$matrix.m24 = this._determinant3x3(a1, a2, a3, c1, c2, c3, d1, d2, d3);
    this.$matrix.m34 = -this._determinant3x3(a1, a2, a3, b1, b2, b3, d1, d2, d3);
    this.$matrix.m44 = this._determinant3x3(a1, a2, a3, b1, b2, b3, c1, c2, c3);
  }

  loadSTRUCT(reader: StructReader<this>) {
    reader(this);
    // a file saved before isPersp was a bool has it as 0 or 1
    this.isPersp = !!this.isPersp;

    const saved = this as any;
    this.load(saved.mat);
    saved.__mat = saved.mat;
    //delete saved.mat;
  }
}

const lookat_cache_vs3: util.cachering<Vector3> = util.cachering.fromConstructor(Vector3, 512);
const lookat_cache_ms: util.cachering<Matrix4> = util.cachering.fromConstructor(Matrix4, 512);
const euler_rotate_mats: util.cachering<Matrix4> = util.cachering.fromConstructor(Matrix4, 512);
const makenormalcache: util.cachering<Vector3> = util.cachering.fromConstructor(Vector3, 512);
const temp_mats: util.cachering<Matrix4> = util.cachering.fromConstructor(Matrix4, 512);
const preMultTemp: Matrix4 = new Matrix4();
const vec_temp_mats: util.cachering<Matrix4> = util.cachering.fromConstructor(Matrix4, 64);

export type VectorArg<
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- V pins the vector type at call sites below; the alias itself only needs N
  V extends Vector2 | Vector3 | Vector4 | Quat,
  N extends 2 | 3 | 4,
> = VectorLikeOrHigher<N>;

export type Vector2Like = VectorArg<Vector2, 2>;
export type Vector3Like = VectorArg<Vector3, 3>;
export type Vector4Like = VectorArg<Vector4, 4>;

// static assert that Vectors convert to IBaseVectors
// since we can't use 'implements' keyword in mixins
type AssertVectorIBaseVector<N extends 2 | 3 | 4, V extends IBaseVector<N>> = V;
/* eslint-disable @typescript-eslint/no-unused-vars -- each alias exists only to fail compilation if the constraint above breaks */
type A = AssertVectorIBaseVector<2, Vector2>;
type B = AssertVectorIBaseVector<3, Vector3>;
type C = AssertVectorIBaseVector<4, Vector4>;
type D = AssertVectorIBaseVector<4, Quat>;
/* eslint-enable @typescript-eslint/no-unused-vars */
