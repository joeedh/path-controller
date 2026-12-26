import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import { Category, type FieldsOf } from "./category";
import { FLAG_BITS } from "./flag_bits";
import { takeField } from "./saved_fields";

/** What may be done with a property. Every property has it, under `access`. */
export class Access extends Category {
  static readonly key = "access";
  static readonly fields: FieldsOf<Access> = {
    readOnly     : { type: "bool", default: false },
    private      : { type: "bool", default: false },
    optional     : { type: "bool", default: false },
    undo         : { type: "bool", default: true },
    saveLastValue: { type: "bool", default: true },
    realtime     : { type: "bool", default: true },
    noDefault    : { type: "bool", default: false },
  };
  // `optional` is a word of the script language
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Access {
  readOnly      : bool;
  private       : bool;
  isOptional    : bool | this.optional;
  undo          : bool;
  saveLastValue : bool;
  realtime      : bool;
  noDefault     : bool;
}`
  );

  /** Widgets show the value and do not change it. */
  declare readOnly: boolean;
  /** Left out of the interface, and out of the inputs a macro takes over from its tools. */
  declare private: boolean;
  /** The value may be `undefined`, and the theme editor offers to clear it. */
  declare optional: boolean;
  /** A widget's edits go on the undo stack. */
  declare undo: boolean;
  /** A tool input starts at the value it was last run with. */
  declare saveLastValue: boolean;
  /** Widgets write during a drag or while text is typed, and not only at the end. */
  declare realtime: boolean;
  /** A tool never starts this input at a remembered value, whatever `saveLastValue` says. */
  declare noDefault: boolean;

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT((access) => {
      reader(access);
      const optional = takeField(access, "isOptional");
      if (optional !== undefined) {
        access.optional = optional as boolean;
      }
    });
  }
}

/** Which bit of a saved `flag` holds each field, and the value of the field when it is set. */
const ACCESS_BITS = [
  ["readOnly", FLAG_BITS.READ_ONLY, true],
  ["private", FLAG_BITS.PRIVATE, true],
  ["optional", FLAG_BITS.OPTIONAL, true],
  ["undo", FLAG_BITS.NO_UNDO, false],
  ["saveLastValue", FLAG_BITS.SAVE_LAST_VALUE, true],
  ["realtime", FLAG_BITS.NO_REALTIME, false],
  ["noDefault", FLAG_BITS.NO_DEFAULT, true],
] as const;

/** Every bit that `Access` holds. */
export const ACCESS_MASK = ACCESS_BITS.reduce((mask, [, bit]) => mask | bit, 0);

export function packAccess(access: Access): number {
  let flag = 0;
  const values = access._values;
  for (const [name, bit, whenSet] of ACCESS_BITS) {
    if (values[name] === whenSet) {
      flag |= bit;
    }
  }
  return flag;
}

/** Sets `access` from the bits of `flag`, which do not say which fields were chosen. */
export function unpackAccess(access: Access, flag: number): void {
  // not `access.load`, since every property built comes through here
  const values = access._values;
  for (const [name, bit, whenSet] of ACCESS_BITS) {
    values[name] = (flag & bit) !== 0 ? whenSet : !whenSet;
  }
}
