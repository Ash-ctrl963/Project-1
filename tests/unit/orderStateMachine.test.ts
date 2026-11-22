import { describe, it, expect } from "vitest";
import {
  canTransition,
  nextStatuses,
  roleMayTransitionTo,
  assertTransitionAllowed,
  tableStatusForOrderStatus,
  InvalidStatusTransitionError,
  StatusTransitionNotPermittedError,
  ORDER_TRANSITIONS,
  TERMINAL_STATUSES,
} from "@/lib/orders/stateMachine";
import { orderStatusEnum } from "@/db/schema";

describe("order state machine transitions", () => {
  it("allows the happy path end to end", () => {
    expect(canTransition("PENDING", "PAID")).toBe(true);
    expect(canTransition("PAID", "CONFIRMED")).toBe(true);
    expect(canTransition("CONFIRMED", "PREPARING")).toBe(true);
    expect(canTransition("PREPARING", "READY")).toBe(true);
    expect(canTransition("READY", "SERVED")).toBe(true);
    expect(canTransition("SERVED", "COMPLETED")).toBe(true);
  });

  it("allows PENDING -> CONFIRMED so a cash order can skip the PAID step", () => {
    expect(canTransition("PENDING", "CONFIRMED")).toBe(true);
  });

  it("refuses to skip ahead or move backwards", () => {
    expect(canTransition("PENDING", "READY")).toBe(false);
    expect(canTransition("PREPARING", "CONFIRMED")).toBe(false);
    expect(canTransition("SERVED", "PREPARING")).toBe(false);
    expect(canTransition("READY", "PENDING")).toBe(false);
  });

  it("treats CANCELLED and REFUNDED as terminal", () => {
    for (const terminal of TERMINAL_STATUSES) {
      expect(nextStatuses(terminal)).toHaveLength(0);
    }
  });

  it("still allows a refund after completion", () => {
    expect(canTransition("COMPLETED", "REFUNDED")).toBe(true);
    expect(canTransition("COMPLETED", "SERVED")).toBe(false);
  });

  it("every status in the enum has an entry, so no status is unreachable by omission", () => {
    for (const status of orderStatusEnum.enumValues) {
      expect(ORDER_TRANSITIONS[status]).toBeDefined();
    }
  });

  it("never lists a transition to a status that isn't in the enum", () => {
    for (const targets of Object.values(ORDER_TRANSITIONS)) {
      for (const target of targets) {
        expect(orderStatusEnum.enumValues).toContain(target);
      }
    }
  });
});

describe("order state machine role permissions", () => {
  it("lets kitchen drive preparation but not money", () => {
    expect(roleMayTransitionTo("KITCHEN", "PREPARING")).toBe(true);
    expect(roleMayTransitionTo("KITCHEN", "READY")).toBe(true);
    expect(roleMayTransitionTo("KITCHEN", "REFUNDED")).toBe(false);
    expect(roleMayTransitionTo("KITCHEN", "CANCELLED")).toBe(false);
  });

  it("restricts cancel and refund to management", () => {
    expect(roleMayTransitionTo("RESTAURANT_OWNER", "REFUNDED")).toBe(true);
    expect(roleMayTransitionTo("MANAGER", "CANCELLED")).toBe(true);
    expect(roleMayTransitionTo("RECEPTION", "REFUNDED")).toBe(false);
    expect(roleMayTransitionTo("STAFF", "CANCELLED")).toBe(false);
  });

  it("lets reception run the floor", () => {
    expect(roleMayTransitionTo("RECEPTION", "CONFIRMED")).toBe(true);
    expect(roleMayTransitionTo("RECEPTION", "SERVED")).toBe(true);
    expect(roleMayTransitionTo("RECEPTION", "COMPLETED")).toBe(true);
  });
});

describe("assertTransitionAllowed", () => {
  it("passes for a legal transition by a permitted role", () => {
    expect(() => assertTransitionAllowed("CONFIRMED", "PREPARING", "KITCHEN")).not.toThrow();
  });

  it("reports an illegal transition as illegal, not as a permissions problem", () => {
    // Owner may do anything they're allowed to; the move itself is the issue.
    expect(() => assertTransitionAllowed("PENDING", "READY", "RESTAURANT_OWNER")).toThrow(
      InvalidStatusTransitionError
    );
  });

  it("reports a legal transition by the wrong role as a permissions problem", () => {
    expect(() => assertTransitionAllowed("PREPARING", "CANCELLED", "KITCHEN")).toThrow(
      StatusTransitionNotPermittedError
    );
  });

  it("refuses to move an already-terminal order", () => {
    expect(() => assertTransitionAllowed("CANCELLED", "CONFIRMED", "RESTAURANT_OWNER")).toThrow(
      InvalidStatusTransitionError
    );
  });
});

describe("tableStatusForOrderStatus", () => {
  it("occupies the table while the order is live", () => {
    expect(tableStatusForOrderStatus("PENDING")).toBe("ORDERED");
    expect(tableStatusForOrderStatus("CONFIRMED")).toBe("ORDERED");
    expect(tableStatusForOrderStatus("PREPARING")).toBe("PREPARING");
    expect(tableStatusForOrderStatus("READY")).toBe("READY");
  });

  it("frees the table once the order is finished or abandoned", () => {
    expect(tableStatusForOrderStatus("COMPLETED")).toBe("AVAILABLE");
    expect(tableStatusForOrderStatus("CANCELLED")).toBe("AVAILABLE");
    expect(tableStatusForOrderStatus("REFUNDED")).toBe("AVAILABLE");
  });
});
