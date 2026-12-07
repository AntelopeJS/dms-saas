const AUTOMATION_INTERFACE_PACKAGE = "@antelopejs/interface-dms-automation";

/** The optional automation interface package, as the guarded loader resolves it. */
export type AutomationInterface =
  typeof import("@antelopejs/interface-dms-automation");

interface ModuleLoadError extends Error {
  code?: string;
}

let automationInterfacePromise:
  | Promise<AutomationInterface | undefined>
  | undefined;
let loadedAutomationInterface: AutomationInterface | undefined;

function isMissingAutomationInterface(error: ModuleLoadError): boolean {
  const firstLine = error.message.split("\n", 1)[0] ?? "";
  return (
    ["MODULE_NOT_FOUND", "ERR_MODULE_NOT_FOUND"].includes(error.code ?? "") &&
    (firstLine === `Cannot find module '${AUTOMATION_INTERFACE_PACKAGE}'` ||
      firstLine.startsWith(
        `Cannot find package '${AUTOMATION_INTERFACE_PACKAGE}' imported from `,
      ))
  );
}

async function loadAutomationInterface(): Promise<
  AutomationInterface | undefined
> {
  try {
    loadedAutomationInterface =
      await import("@antelopejs/interface-dms-automation");
    return loadedAutomationInterface;
  } catch (error) {
    if (error instanceof Error && isMissingAutomationInterface(error))
      return undefined;
    throw error;
  }
}

/** Resolves the automation interface once; `undefined` when it is not installed. */
export function getAutomationInterface(): Promise<
  AutomationInterface | undefined
> {
  automationInterfacePromise ??= loadAutomationInterface();
  return automationInterfacePromise;
}

/**
 * The run whose step executes in the caller's async chain; `undefined` outside
 * any step, and until {@link getAutomationInterface} resolved the package, so
 * without it.
 */
export function currentProcedureOrigin():
  | ReturnType<AutomationInterface["GetProcedureOrigin"]>
  | undefined {
  return loadedAutomationInterface?.GetProcedureOrigin();
}
