import type {
  ControllerClass,
  RequestContext,
} from "@antelopejs/interface-api";
import { controllerRoutes, forbiddenBodies } from "./routes";

/**
 * What the DMS guards of a controller's routes answer to a request, by method
 * name: the 403 bodies of the guards that refuse it, for each route with at
 * least one. Each route's controller properties and parameters are computed
 * as the API module does, without running the route itself. Needs
 * `useMongoDatabase` and `useDmsAuth`.
 */
export async function guardRefusals(
  controller: ControllerClass,
  request: RequestContext,
): Promise<Record<string, unknown[]>> {
  const refusals: Record<string, unknown[]> = {};
  for (const [name, route] of controllerRoutes(controller)) {
    const bodies = await forbiddenBodies(route, request);
    if (bodies.length > 0) refusals[name] = bodies;
  }
  return refusals;
}
