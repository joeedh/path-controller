// The `|Label` and `::Hotkey` suffixes a toolpath can carry in a menu or a button. Internal:
// no barrel re-exports this module

/**
 * Splits `path|Label::Hotkey` into its parts. Either suffix is optional and they may come in
 * either order; a suffix runs until the other one starts.
 */
export function parsePathOverrides(path: string): {
  path: string;
  uiname?: string;
  hotkey?: string;
} {
  const parts: [string, string | undefined, string | undefined] = ["", undefined, undefined];

  const TOOLPATH = 0;
  const NAME = 1;
  const HOTKEY = 2;
  let part: 0 | 1 | 2 = TOOLPATH;

  for (let i = 0; i < path.length; i++) {
    const c = path[i];
    const n = i < path.length - 1 ? path[i + 1] : "";

    if (c === "|") {
      part = NAME;
      parts[NAME] = "";
      continue;
    } else if (c === ":" && n === ":") {
      part = HOTKEY;
      parts[HOTKEY] = "";
      i++;
      continue;
    }

    parts[part] += c;
  }

  return {
    path  : parts[TOOLPATH].trim(),
    uiname: parts[NAME] ? parts[NAME].trim() : undefined,
    hotkey: parts[HOTKEY] ? parts[HOTKEY].trim() : undefined,
  };
}
