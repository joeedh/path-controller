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
  noteFollowedInputMoved();
}

/** The side that follows the gen and the toolstack revision, installed by tool_can_run.ts. */
export interface FollowerWake {
  /** Whether anything follows them, so that a move is worth a flush. */
  wanted(): boolean;
  run(): void;
}

let wake: FollowerWake | undefined;
let schedule: (() => void) | undefined;
let pending = false;
let running = false;

export function setFollowerWake(follower: FollowerWake): void {
  wake = follower;
}

/** Installed by pathwatch.ts, so that the wake runs in the same flush as the watchers. */
export function setFollowerFlushScheduler(scheduler: () => void): void {
  schedule = scheduler;
}

/**
 * Asks for the followers to be woken at the next flush. Called when the gen moves, by
 * `ToolStack.touch()` and when a modal ends. A move made while the followers run is ignored, so a
 * `canRun` that notifies cannot keep the flush going. The gates still see the move at the next
 * wake or update.
 */
export function noteFollowedInputMoved(): void {
  if (pending || running || !wake?.wanted()) {
    return;
  }
  pending = true;
  if (schedule !== undefined) {
    schedule();
  } else {
    queueMicrotask(runFollowerWake);
  }
}

/** Wakes the followers once, if a move asked for it. Called at the end of each flush. */
export function runFollowerWake(): void {
  if (!pending || wake === undefined) {
    return;
  }
  pending = false;
  running = true;
  try {
    wake.run();
  } finally {
    running = false;
  }
}
