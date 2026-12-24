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
