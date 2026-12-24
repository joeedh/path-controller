import { PropFlags } from "../toolprop_abstract";
import { Category, type FieldsOf } from "./category";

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
}

/** Which bit of a saved `flag` holds each field, and the value of the field when it is set. */
const ACCESS_BITS = [
  ["readOnly", PropFlags.READ_ONLY, true],
  ["private", PropFlags.PRIVATE, true],
  ["optional", PropFlags.OPTIONAL, true],
  ["undo", PropFlags.NO_UNDO, false],
  ["saveLastValue", PropFlags.SAVE_LAST_VALUE, true],
  ["realtime", PropFlags.NO_REALTIME, false],
  ["noDefault", PropFlags.NO_DEFAULT, true],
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
