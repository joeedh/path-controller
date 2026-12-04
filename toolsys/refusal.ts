import type { ToolRefusedError } from "./toolop";
import { logRefusal, refusalDefault, type RefusalReporter } from "./refusal_default";

export type { RefusalReporter } from "./refusal_default";

let appReporter: RefusalReporter | undefined;

/**
 * Replaces how a refused command is reported. Pass undefined to go back to the library's
 * default, which shows the reason as a notification when a screen is running.
 */
export function setRefusalReporter(reporter: RefusalReporter | undefined): void {
  appReporter = reporter;
}

/** Hands a refusal to the app's reporter, or the default. A reporter that throws is logged. */
export function reportRefusal(error: ToolRefusedError, ctx?: unknown): void {
  try {
    (appReporter ?? refusalDefault.reporter)(error, ctx);
  } catch (reporterError) {
    console.error("the refusal reporter threw", reporterError);
    logRefusal(error);
  }
}

/**
 * Reports `error` if it is a refusal and returns true; returns false for any other error.
 * Recognises a refusal by name, as `ToolRefusedError.is` does, so that modules `toolop`
 * itself imports can call it.
 */
export function reportIfRefused(error: unknown, ctx?: unknown): boolean {
  if (error instanceof Error && error.name === "ToolRefusedError") {
    reportRefusal(error as ToolRefusedError, ctx);
    return true;
  }
  return false;
}
