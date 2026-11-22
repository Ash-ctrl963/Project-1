import type { OrderStatus, Role } from "@/db/schema";

/**
 * The single source of truth for which order status transitions are legal.
 *
 * Kept as pure data + pure functions (no database, no I/O) so the rules can
 * be unit-tested exhaustively and so every caller -- the staff dashboard
 * route today, a Phase 6 payment webhook tomorrow -- is forced through the
 * same check rather than each re-deriving "what's allowed from here".
 *
 * Mirrors ARCHITECTURE.md §9. The happy path is:
 *   PENDING -> PAID -> CONFIRMED -> PREPARING -> READY -> SERVED -> COMPLETED
 * with CANCELLED reachable early and REFUNDED reachable once money moved.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  // PENDING -> CONFIRMED is intentionally allowed: Phase 5 has no payment
  // provider yet, so a restaurant taking cash (or accepting an order to be
  // settled at the table) must be able to move forward without a PAID step.
  // Phase 6 doesn't need to remove this -- an online order simply goes
  // PENDING -> PAID via the verified webhook instead.
  PENDING: ["PAID", "CONFIRMED", "CANCELLED"],
  PAID: ["CONFIRMED", "CANCELLED", "REFUNDED"],
  CONFIRMED: ["PREPARING", "CANCELLED", "REFUNDED"],
  PREPARING: ["READY", "CANCELLED", "REFUNDED"],
  READY: ["SERVED", "CANCELLED", "REFUNDED"],
  SERVED: ["COMPLETED", "REFUNDED"],
  // Terminal states. COMPLETED -> REFUNDED stays open because refunds are
  // frequently requested after the fact; the other two are truly final.
  COMPLETED: ["REFUNDED"],
  CANCELLED: [],
  REFUNDED: [],
};

/** Statuses from which no further transition is possible. */
export const TERMINAL_STATUSES: readonly OrderStatus[] = ["CANCELLED", "REFUNDED"];

/**
 * Which roles may perform which transitions.
 *
 * KITCHEN deliberately gets only the preparation-flow transitions -- the
 * brief scopes that role to "orders and preparation status". Cancelling and
 * refunding move money and are restricted to management; RECEPTION handles
 * the floor (confirming, serving, completing) but not refunds.
 */
const MANAGEMENT: readonly Role[] = ["RESTAURANT_OWNER", "MANAGER"];
const FLOOR: readonly Role[] = ["RESTAURANT_OWNER", "MANAGER", "RECEPTION"];
const KITCHEN_FLOW: readonly Role[] = [
  "RESTAURANT_OWNER",
  "MANAGER",
  "RECEPTION",
  "KITCHEN",
];

export const TRANSITION_ROLES: Record<OrderStatus, readonly Role[]> = {
  PAID: FLOOR, // recording a manual/cash payment
  CONFIRMED: FLOOR,
  PREPARING: KITCHEN_FLOW,
  READY: KITCHEN_FLOW,
  SERVED: FLOOR,
  COMPLETED: FLOOR,
  CANCELLED: MANAGEMENT,
  REFUNDED: MANAGEMENT,
  PENDING: MANAGEMENT, // not reachable as a target; listed for exhaustiveness
};

export class InvalidStatusTransitionError extends Error {
  constructor(
    public readonly from: OrderStatus,
    public readonly to: OrderStatus
  ) {
    super(
      TERMINAL_STATUSES.includes(from)
        ? `This order is already ${from.toLowerCase()} and can't be changed`
        : `An order can't go from ${from.toLowerCase()} to ${to.toLowerCase()}`
    );
    this.name = "InvalidStatusTransitionError";
  }
}

export class StatusTransitionNotPermittedError extends Error {
  constructor(
    public readonly role: Role,
    public readonly to: OrderStatus
  ) {
    super(`Your role doesn't have permission to mark an order ${to.toLowerCase()}`);
    this.name = "StatusTransitionNotPermittedError";
  }
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export function nextStatuses(from: OrderStatus): readonly OrderStatus[] {
  return ORDER_TRANSITIONS[from];
}

export function roleMayTransitionTo(role: Role, to: OrderStatus): boolean {
  // SUPER_ADMIN is a platform-level role with no restaurant membership; it
  // never appears in TRANSITION_ROLES and is handled by tenant scoping
  // before it ever reaches here.
  return TRANSITION_ROLES[to].includes(role);
}

/**
 * Throws unless `role` may move an order from `from` to `to`. Checks the
 * transition's validity first so an illegal move reports as illegal rather
 * than as a permissions problem, which is the more useful error.
 */
export function assertTransitionAllowed(
  from: OrderStatus,
  to: OrderStatus,
  role: Role
): void {
  if (!canTransition(from, to)) {
    throw new InvalidStatusTransitionError(from, to);
  }
  if (!roleMayTransitionTo(role, to)) {
    throw new StatusTransitionNotPermittedError(role, to);
  }
}

/**
 * Which table status a given order status implies, or null to leave the
 * table alone. Phase 2 shipped the table state machine with manual
 * transitions only and a note that orders would drive it in Phase 5; this
 * is that wiring.
 */
export function tableStatusForOrderStatus(
  status: OrderStatus
): "ORDERED" | "PREPARING" | "READY" | "COMPLETED" | "AVAILABLE" | null {
  switch (status) {
    case "PENDING":
    case "PAID":
    case "CONFIRMED":
      return "ORDERED";
    case "PREPARING":
      return "PREPARING";
    case "READY":
      return "READY";
    case "SERVED":
      return "COMPLETED";
    // A completed or abandoned order frees the table for the next guest.
    case "COMPLETED":
    case "CANCELLED":
    case "REFUNDED":
      return "AVAILABLE";
    default:
      return null;
  }
}
