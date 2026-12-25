import { Bitfield, Enum, ToolPropertyBase } from "../toolsys/toolprop";

/**
 * The `Enum` of a property whose value is one of a set of items, or any number of them. A path can
 * resolve to a `DataList`, which has no categories, so `prop` may be anything.
 */
export const itemsOf = (prop: unknown) =>
  prop instanceof ToolPropertyBase && prop.has(Enum) ? prop.enum : undefined;

/** Whether the value of `prop` is any number of its items at once, as bits. */
export const isBitfield = (prop: unknown) => prop instanceof ToolPropertyBase && prop.has(Bitfield);
