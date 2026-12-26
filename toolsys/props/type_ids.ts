import type { ToolProperty } from "./builtin";

/**
 * The number that `toJSON` has for the type of a property, by the name it had when the numbers were
 * the types. `DataPathSetOp` saves the names with its `destType` input, so they cannot change.
 */
export const SAVED_TYPES = {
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
} as const;

/** Has an entry for every member of `ToolProperty`, which the typecheck enforces. */
const SAVED_TYPE_OF: Record<ToolProperty["type"], number> = {
  int        : SAVED_TYPES.INT,
  string     : SAVED_TYPES.STRING,
  bool       : SAVED_TYPES.BOOL,
  enum       : SAVED_TYPES.ENUM,
  flag       : SAVED_TYPES.FLAG,
  float      : SAVED_TYPES.FLOAT,
  vec2       : SAVED_TYPES.VEC2,
  vec3       : SAVED_TYPES.VEC3,
  vec4       : SAVED_TYPES.VEC4,
  mat4       : SAVED_TYPES.MATRIX4,
  quat       : SAVED_TYPES.QUAT,
  list       : SAVED_TYPES.PROPLIST,
  stringSet  : SAVED_TYPES.STRSET,
  curve      : SAVED_TYPES.CURVE,
  floatArray : SAVED_TYPES.FLOAT_ARRAY,
  report     : SAVED_TYPES.REPORT,
  arrayBuffer: SAVED_TYPES.ARRAY_BUFFER,
};

/** Whether `type` is the tag of one of path.ux's own property classes. */
export const isBuiltinType = (type: string): type is ToolProperty["type"] =>
  Object.hasOwn(SAVED_TYPE_OF, type);

/** The number for the property type `type`, or 0 for an app's own type. */
export const savedTypeId = (type: string): number =>
  isBuiltinType(type) ? SAVED_TYPE_OF[type] : 0;
