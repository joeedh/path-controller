import type { ToolRefusedError } from "./toolop";

/** Receives a command that was refused on a route with no control to grey: a hotkey or a button. */
export type RefusalReporter = (error: ToolRefusedError, ctx: unknown) => void;

/** Writes a refusal to the console. The reporter of last resort. */
export function logRefusal(error: ToolRefusedError) {
  console.warn(`could not run "${error.toolpath ?? "tool"}": ${error.reason}`);
}

/** The reporter used when the app has set none. The UI layer replaces it with one that shows the reason. */
export const refusalDefault: { reporter: RefusalReporter } = { reporter: logRefusal };

/** Sets the default an app's reporter replaces. */
export function _setDefaultRefusalReporter(reporter: RefusalReporter): void {
  refusalDefault.reporter = reporter;
}
