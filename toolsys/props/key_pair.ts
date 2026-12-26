import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";

/** An entry of a map, which is how a file holds one. */
export class EnumKeyPair {
  static loadMap<
    KEY extends string | number, //
    VALUE extends string | number,
  >(obj: EnumKeyPair[] | undefined): Record<KEY, VALUE> {
    if (!obj) {
      return {} as Record<KEY, VALUE>;
    }

    const ret: Record<KEY, VALUE> = {} as Record<KEY, VALUE>;
    for (const k of obj) {
      ret[k.key as KEY] = k.val as VALUE;
    }

    return ret;
  }

  static saveMap(obj: Record<string, string | number> | undefined): EnumKeyPair[] {
    obj = obj === undefined ? {} : obj;
    const ret: EnumKeyPair[] = [];

    for (const k in obj) {
      ret.push(new EnumKeyPair(k, obj[k]));
    }

    return ret;
  }

  static STRUCT: string;

  key: string | number;
  val: string | number;
  key_is_int: boolean;
  val_is_int: boolean;

  constructor(key?: string | number | boolean, val?: string | number | boolean) {
    this.key = "" + key;
    this.val = "" + val;
    this.key_is_int = typeof key === "number" || typeof key === "boolean";
    this.val_is_int = typeof val === "number" || typeof val === "boolean";
  }

  loadSTRUCT(reader: StructReader<this>): void {
    reader(this);

    if (this.val_is_int) {
      this.val = Number(this.val);
    }

    if (this.key_is_int) {
      this.key = Number(this.key);
    }
  }
}

EnumKeyPair.STRUCT = `
EnumKeyPair {
  key        : string;
  val        : string;
  key_is_int : bool;
  val_is_int : bool;
}
`;
nstructjs.register(EnumKeyPair);

/** Turns the fields of `target` that a file held as pairs back into maps. */
export function loadMaps(target: object, names: readonly string[]): void {
  const fields = target as Record<string, unknown>;
  for (const name of names) {
    const pairs = fields[name];
    if (Array.isArray(pairs)) {
      fields[name] = EnumKeyPair.loadMap(pairs as EnumKeyPair[]);
    }
  }
}
