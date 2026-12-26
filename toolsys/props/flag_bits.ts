/**
 * What each bit of a property's `flag` means. Files from before version 3 and `toJSON` hold these
 * bits. In memory, and in a file since, they are fields of `access` and of the `ui` of a category.
 */
export const FLAG_BITS = {
  PRIVATE              : 2,
  USE_ICONS            : 64,
  SAVE_LAST_VALUE      : 256,
  READ_ONLY            : 512,
  SIMPLE_SLIDER        : 1 << 10,
  FORCE_ROLLER_SLIDER  : 1 << 11,
  EDIT_AS_BASE_UNIT    : 1 << 13,
  NO_UNDO              : 1 << 14,
  FORCE_ENUM_CHECKBOXES: 1 << 16,
  NO_DEFAULT           : 1 << 17,
  NO_REALTIME          : 1 << 18,
  MULTILINE_STRING     : 1 << 19,
  RICH_TEXT_STRING     : 1 << 20,
  OPTIONAL             : 1 << 21,
} as const;
