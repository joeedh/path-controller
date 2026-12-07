// Kept out of pathwatch.ts, which the pathux barrel re-exports: this counter is not public API

let notifyGen = 1;

/**
 * Moves on every `notifyPathChange`, with a path or without. A reader that cannot say which paths
 * it depends on, such as a button asking a command's `canRun`, compares it with the value it last
 * saw. A raw write that notifies nobody does not move it.
 */
export function getPathNotifyGen(): number {
  return notifyGen;
}

/** Called by `notifyPathChange` alone. */
export function bumpPathNotifyGen(): void {
  notifyGen++;
}
