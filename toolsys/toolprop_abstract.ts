/**
 * Maps prop type names to integers.
 * These can be combined into a bitmask.
 **/
export const PropTypes = {
  INT         : 1,
  STRING      : 2,
  BOOL        : 4,
  ENUM        : 8,
  FLAG        : 16,
  FLOAT       : 32,
  VEC2        : 64,
  VEC3        : 128,
  VEC4        : 256,
  MATRIX4     : 512,
  QUAT        : 1024,
  PROPLIST    : 4096,
  STRSET      : 8192,
  CURVE       : 16384,
  FLOAT_ARRAY : 32768,
  REPORT      : 65536,
  ARRAY_BUFFER: 65536 << 1,
  //ITER : 8192<<1
} as const;
export type PropTypes = typeof PropTypes;

export const PropSubTypes: Record<string, number> = {
  COLOR: 1,
};

//flags
export const PropFlags = {
  SELECT                : 1,
  PRIVATE               : 2,
  LABEL                 : 4,
  USE_ICONS             : 64 /* Implies FORCE_ENUM_CHECKBOXES (for enum/flag properties). */,
  USE_CUSTOM_GETSET     : 128, //used by controller.js interface
  SAVE_LAST_VALUE       : 256,
  READ_ONLY             : 512,
  SIMPLE_SLIDER         : 1 << 10,
  FORCE_ROLLER_SLIDER   : 1 << 11,
  USE_BASE_UNDO         : 1 << 12, //internal to simple_controller.js
  EDIT_AS_BASE_UNIT     : 1 << 13, //user textbox input should be interpreted in display unit
  NO_UNDO               : 1 << 14,
  USE_CUSTOM_PROP_GETTER: 1 << 15, //hrm, not sure I need this
  FORCE_ENUM_CHECKBOXES : 1 << 16 /* Use a strip of checkboxes, also applies to flag properties. */,
  NO_DEFAULT            : 1 << 17,
  // ux widgets should not update the prop in real time during e.g.
  // sliding, text editing, etc.  Currently untested.
  NO_REALTIME           : 1 << 18,
  MULTILINE_STRING      : 1 << 19,
  RICH_TEXT_STRING      : 1 << 20,
  OPTIONAL              : 1 << 21,
} as const;
