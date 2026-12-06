import { ACTIONS } from "./actions";
import { DATA_NODES } from "./data-nodes";
import { getAutomationInterface } from "./interface";
import { TRIGGERS } from "./triggers";

export * from "./events";

/**
 * Declares the saas automation node types when the optional automation
 * interface package is installed; without it, nothing is registered.
 */
export async function registerAutomationNodes(): Promise<void> {
  const automation = await getAutomationInterface();
  if (!automation) return;
  for (const trigger of TRIGGERS) automation.RegisterTriggerType(trigger);
  for (const action of ACTIONS) automation.RegisterActionType(action);
  for (const node of DATA_NODES) automation.RegisterDataNodeType(node);
}

/** Withdraws every node type {@link registerAutomationNodes} declared. */
export async function unregisterAutomationNodes(): Promise<void> {
  const automation = await getAutomationInterface();
  if (!automation) return;
  for (const trigger of TRIGGERS) automation.UnregisterTriggerType(trigger.id);
  for (const action of ACTIONS) automation.UnregisterActionType(action.id);
  for (const node of DATA_NODES) automation.UnregisterDataNodeType(node.id);
}
