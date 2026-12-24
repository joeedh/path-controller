import nstructjs from "../../util/struct";
import { PropTypes } from "../toolprop_abstract";
import { ToolProperty, type OptionsOf } from "./base";
import { Access } from "./access";
import { Buffer } from "./elements";

const BUFFER_CATEGORIES = [Access, Buffer] as const;

export class FloatArrayProperty extends ToolProperty<
  number[],
  PropTypes["FLOAT_ARRAY"],
  typeof BUFFER_CATEGORIES
> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.FloatArrayProperty {
  value : array(float);
}`
  );
  static PROP_TYPE_ID = PropTypes.FLOAT_ARRAY;
  static categories = BUFFER_CATEGORIES;

  declare buffer: Buffer;
  value: number[];

  constructor(
    value?: Iterable<number | boolean>,
    options?: OptionsOf<typeof BUFFER_CATEGORIES, PropTypes["FLOAT_ARRAY"]>
  ) {
    super(options);

    this.value = [];

    if (value !== undefined) {
      this.setValue(value);
    }
  }

  [Symbol.iterator](): IterableIterator<number> {
    return this.value[Symbol.iterator]();
  }

  setValue(value?: Iterable<number | boolean>): void {
    if (value === undefined) {
      throw new Error("value was undefined in FloatArrayProperty's setValue method");
    }

    this.value.length = 0;

    for (const item of value) {
      if (typeof item !== "number" && typeof item !== "boolean") {
        console.log(value);
        throw new Error("bad item for FloatArrayProperty " + item);
      }

      this.value.push(item as number);
    }

    super.setValue(this.value);
  }

  push(item: number | boolean): void {
    if (typeof item !== "number" && typeof item !== "boolean") {
      throw new Error("bad item for FloatArrayProperty " + item);
    }

    this.value.push(item as number);
  }

  getValue(): number[] {
    return this.value;
  }

  equals(b: this): boolean {
    if (this.value.length !== b.value.length) {
      return false;
    }

    for (let i = 0; i < this.value.length; i++) {
      if (this.value[i] !== b.value[i]) {
        return false;
      }
    }

    return true;
  }

  clear(): this {
    this.value.length = 0;
    return this;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    b.value = this.value.slice();
  }
}

export class ArrayBufferProperty extends ToolProperty<
  ArrayBuffer,
  PropTypes["ARRAY_BUFFER"],
  typeof BUFFER_CATEGORIES
> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
    toolprop.ArrayBufferProperty {
      data : arraybuffer(byte);
    }
  `
  );

  static PROP_TYPE_ID = PropTypes.ARRAY_BUFFER;
  static categories = BUFFER_CATEGORIES;

  declare buffer: Buffer;

  constructor(
    value?: ArrayBuffer,
    options?: OptionsOf<typeof BUFFER_CATEGORIES, PropTypes["ARRAY_BUFFER"]>
  ) {
    super(options);
    this.data = value ?? new ArrayBuffer(0);
  }

  setValue(buffer: ArrayBuffer) {
    this.data = buffer;
    super.setValue(buffer);
  }

  getValue(): ArrayBuffer {
    return this.data;
  }

  equals(b: this): boolean {
    if (this.data.byteLength !== b.data.byteLength) {
      return false;
    }

    const va = new Uint8Array(this.data);
    const vb = new Uint8Array(b.data);

    for (let i = 0; i < va.length; i++) {
      if (va[i] !== vb[i]) {
        return false;
      }
    }

    return true;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    // how do you copy arraybuffers properly?
    b.data = new Uint8Array(Array.from(new Uint8Array(this.data))).buffer;
  }

  calcMemSize(): number {
    return super.calcMemSize() + this.data.byteLength;
  }
}
