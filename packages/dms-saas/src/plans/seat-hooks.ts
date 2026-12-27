import { assert } from "@antelopejs/interface-api-util";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { CustomButtonUnavailability } from "@antelopejs/interface-dms/base/types";
import type { ComponentFilterContext } from "@antelopejs/interface-dms/component";
import {
  Hook,
  type InviteDeletedReason,
  RegisterHook,
} from "@antelopejs/interface-dms/hooks";
import { RegisterInviteAvailability } from "@antelopejs/interface-dms/invite-extensions";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import type { Plan } from "../db";
import { PlanModel, TenantSubscriptionModel } from "../db";
import { GetTenantPlanConstraints } from "../implementations/dms-saas/plan-changes";
import {
  isPlatformSupportEntry,
  isPlatformSupportInvite,
} from "./platform-support";
import {
  countOccupiedSeats,
  countSeatedUsers,
  fitsWithinSeatLimit,
  hasSeatCapacity,
} from "./seat-capacity";
import { syncStripeSeatQuantity } from "./seat-sync";

const HTTP_PAYMENT_REQUIRED = 402;

const SEAT_LIMIT_INVITE_UNAVAILABLE: CustomButtonUnavailability = {
  reason: "$saas.plans.seat_limit.invite_unavailable",
};

/** Deletions whose invitation lives on in a successor holding the same seat. */
const REISSUED_INVITE_REASONS: ReadonlySet<InviteDeletedReason> = new Set([
  "resent",
  "replaced",
]);

interface ActivePlanContext {
  plan: Plan;
  stripeSubscriptionId: string | null;
}

async function getActivePlanForTenant(
  tenantId: string,
): Promise<ActivePlanContext | null> {
  const tenantSubscriptionModel = GetModel(TenantSubscriptionModel, tenantId);
  const planModel = GetModel(PlanModel);
  const subscription = await tenantSubscriptionModel.findOne();
  if (!subscription?.planId) return null;
  const plan = await planModel.get(subscription.planId);
  if (!plan) return null;
  return { plan, stripeSubscriptionId: subscription.stripeSubscriptionId };
}

async function enforceSeatCapacity(
  tenantId: string,
  releasedInviteeEmail?: string,
): Promise<void> {
  const active = await getActivePlanForTenant(tenantId);
  if (!active) return;
  const occupied = await countOccupiedSeats(tenantId, releasedInviteeEmail);
  assert(
    hasSeatCapacity(active.plan.maxMembers, occupied),
    HTTP_PAYMENT_REQUIRED,
    "saas.errors.plan.seat_limit_reached",
  );
  const constraints = await GetTenantPlanConstraints(tenantId);
  assert(
    !constraints.admissionBlocked,
    409,
    "saas.errors.plan.admission_blocked",
  );
  if (constraints.pendingPlan) {
    assert(
      hasSeatCapacity(constraints.pendingPlan.maxMembers, occupied),
      HTTP_PAYMENT_REQUIRED,
      "saas.errors.plan.seat_limit_reached",
    );
  }
}

/**
 * Disables the invite action once every seat of the plan, or of the plan
 * scheduled after it, is taken, so the admin learns it before filling the form
 * rather than from the refusal of `INVITE_BEING_CREATED`. Reissuing an existing invitation and inviting a
 * platform owner for support still pass that hook, but are rare enough not to
 * keep the button enabled for them.
 */
async function resolveInviteSeatAvailability({
  tenantId,
}: ComponentFilterContext): Promise<CustomButtonUnavailability | undefined> {
  const active = await getActivePlanForTenant(tenantId);
  if (!active) return undefined;
  const occupied = await countOccupiedSeats(tenantId);
  const { pendingPlan } = await GetTenantPlanConstraints(tenantId);
  const hasFreeSeat = [active.plan, pendingPlan].every(
    (plan) => !plan || hasSeatCapacity(plan.maxMembers, occupied),
  );
  return hasFreeSeat ? undefined : SEAT_LIMIT_INVITE_UNAVAILABLE;
}

/** Bring the billed seat quantity of a per-seat workspace up to date. */
export async function syncSeatsAfterChange(
  tenantId: string,
  idempotencyKey: string,
  releasedInviteeEmail?: string,
): Promise<void> {
  const active = await getActivePlanForTenant(tenantId);
  if (!active) return;
  await syncStripeSeatQuantity({
    tenantId,
    plan: active.plan,
    stripeSubscriptionId: active.stripeSubscriptionId,
    idempotencyKey,
    quantityOverride: releasedInviteeEmail
      ? await countOccupiedSeats(tenantId, releasedInviteeEmail)
      : undefined,
  });
}

async function syncSeatsAfterRemoval(
  tenantId: string,
  removedUserIds: string[],
  idempotencyKey: string,
): Promise<void> {
  const active = await getActivePlanForTenant(tenantId);
  if (!active) return;
  const [currentOccupied, removedSeats] = await Promise.all([
    countOccupiedSeats(tenantId),
    countSeatedUsers(tenantId, removedUserIds),
  ]);
  const nextOccupied = Math.max(0, currentOccupied - removedSeats);
  await syncStripeSeatQuantity({
    tenantId,
    plan: active.plan,
    stripeSubscriptionId: active.stripeSubscriptionId,
    idempotencyKey,
    quantityOverride: nextOccupied,
  });
}

/**
 * `Hook.MEMBER_BEING_CHANGED` as the seat policy reads it. The interface-dms
 * on npm (0.7.4) types it without `kind`; the one built from dms main sends
 * `kind` and leaves `previousIsTenantOwner` out of an `added` change. Typed
 * for both until interface-dms is released: then read
 * `MemberChangeHookPayload` and drop this.
 */
interface SeatChangePayload {
  tenantId: string;
  userId: string;
  kind?: "added" | "removed" | "roles" | "ownership";
  isTenantOwner?: boolean;
  previousIsTenantOwner?: boolean | null;
  deliveryId?: string;
}

/** No plan limits roles, and a removal only frees a seat. */
const SEATLESS_CHANGE_KINDS: ReadonlySet<SeatChangePayload["kind"]> = new Set([
  "roles",
  "removed",
]);

/**
 * Accepted invitations transfer their existing reservation to membership. They
 * still validate: `deliveryId` is not a policy bypass.
 */
async function enforceSeatOnMemberChange(
  change: SeatChangePayload,
): Promise<void> {
  if (SEATLESS_CHANGE_KINDS.has(change.kind)) return;
  const { tenantId, userId, deliveryId } = change;
  const previousIsTenantOwner = change.previousIsTenantOwner ?? null;
  const constraints = await GetTenantPlanConstraints(tenantId);
  assert(
    !constraints.admissionBlocked,
    409,
    "saas.errors.plan.admission_blocked",
  );
  const nextHoldsSeat = !(await isPlatformSupportEntry(
    userId,
    change.isTenantOwner === true,
  ));
  const heldSeat =
    previousIsTenantOwner !== null &&
    !(await isPlatformSupportEntry(userId, previousIsTenantOwner));
  if (!nextHoldsSeat || heldSeat) return;
  const user = deliveryId ? await GetModel(UserModel).get(userId) : undefined;
  const occupied = await countOccupiedSeats(tenantId, user?.email);
  for (const plan of [constraints.currentPlan, constraints.pendingPlan]) {
    if (plan)
      assert(
        fitsWithinSeatLimit(plan.maxMembers, occupied + 1),
        HTTP_PAYMENT_REQUIRED,
        "saas.errors.plan.seat_limit_reached",
      );
  }
}

/**
 * Platform owners entering a workspace they do not own come to support it,
 * never as one of its seats: they pass the quota and leave the billed
 * quantity untouched. A workspace owner is the customer and always holds one.
 *
 * A delivery id means an accepted invitation: the membership takes over the
 * seat that invitation already held, so `MEMBER_BEING_ADDED` and `MEMBER_ADDED`
 * skip it. The accepted invitation is still stored when `MEMBER_ADDED` runs;
 * its deletion right after syncs the count once it no longer holds the seat.
 *
 * An invitation to an already-invited email replaces the existing one (a
 * resend, a renewed link), so that invitee's seat is not claimed twice.
 * `INVITE_DELETED` runs before the row is deleted: an invitation that ends
 * there must not be billed, while a reissued one keeps its seat for its
 * successor. `MEMBER_REMOVED` runs before the memberships are deleted, while
 * they still tell which of them held a seat.
 */
export function registerSeatHooks(): void {
  RegisterInviteAvailability(resolveInviteSeatAvailability);
  RegisterHook(Hook.MEMBER_BEING_CHANGED, async (payload) => {
    await enforceSeatOnMemberChange(payload);
    return undefined;
  });
  RegisterHook(
    Hook.MEMBER_BEING_ADDED,
    async ({ tenantId, userId, isTenantOwner, deliveryId }) => {
      if (deliveryId) return undefined;
      if (await isPlatformSupportEntry(userId, isTenantOwner)) return undefined;
      await enforceSeatCapacity(tenantId);
      return undefined;
    },
  );
  RegisterHook(
    Hook.INVITE_BEING_CREATED,
    async ({ tenantId, email, asTenantOwner }) => {
      if (await isPlatformSupportInvite(email, asTenantOwner)) return undefined;
      await enforceSeatCapacity(tenantId, email);
      return undefined;
    },
  );
  RegisterHook(
    Hook.MEMBER_ADDED,
    async ({ tenantId, userId, isTenantOwner, deliveryId }) => {
      if (deliveryId) return undefined;
      if (await isPlatformSupportEntry(userId, isTenantOwner)) return undefined;
      await syncSeatsAfterChange(
        tenantId,
        `seat-sync:member-added:${tenantId}:${userId}`,
      );
      return undefined;
    },
  );
  RegisterHook(Hook.INVITE_CREATED, async ({ tenantId, inviteId }) => {
    await syncSeatsAfterChange(
      tenantId,
      `seat-sync:invite-created:${tenantId}:${inviteId}`,
    );
    return undefined;
  });
  RegisterHook(
    Hook.INVITE_DELETED,
    async ({ tenantId, inviteId, email, reason }) => {
      await syncSeatsAfterChange(
        tenantId,
        `seat-sync:invite-deleted:${tenantId}:${inviteId}`,
        REISSUED_INVITE_REASONS.has(reason) ? undefined : email,
      );
      return undefined;
    },
  );
  RegisterHook(Hook.MEMBER_REMOVED, async ({ tenantId, userIds }) => {
    await syncSeatsAfterRemoval(
      tenantId,
      userIds,
      `seat-sync:member-removed:${tenantId}:${userIds.join(",")}`,
    );
    return undefined;
  });
}
