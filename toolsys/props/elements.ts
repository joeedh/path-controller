import type { Curve1D } from "../../curve/curve1d";
import type { ToolPropertyBase } from "./base";
import { Category, type FieldsOf } from "./category";

/** The value is a list of properties, all of one kind. */
export class Elements<T extends ToolPropertyBase = ToolPropertyBase> extends Category<T[]> {
  static readonly key = "elements";
  static readonly fields: FieldsOf<Elements> = {
    template: { type: "object", default: undefined },
  };

  /** What a new element is a copy of. */
  declare template: T | undefined;
}

/** The value is raw data, which widgets do not show. */
export class Buffer extends Category<number[] | ArrayBuffer> {
  static readonly key = "buffer";
  static readonly fields: FieldsOf<Buffer> = {};
}

/** The value is a curve. */
export class Curve extends Category<Curve1D> {
  static readonly key = "curve";
  static readonly fields: FieldsOf<Curve> = {};
}
