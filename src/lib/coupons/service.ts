import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, type Tx } from "@/db/client";
import { coupons, branches, menuCategories, menuItems, type Coupon } from "@/db/schema";
import type { CreateCouponInput, UpdateCouponInput } from "@/lib/validation/coupons";

export class CouponCodeConflictError extends Error {
  constructor() {
    super("A coupon with this code already exists");
    this.name = "CouponCodeConflictError";
  }
}

export class CouponNotFoundError extends Error {
  constructor() {
    super("Coupon not found");
    this.name = "CouponNotFoundError";
  }
}

export class InvalidCouponScopeError extends Error {
  constructor(message = "scopeId does not refer to something in this restaurant") {
    super(message);
    this.name = "InvalidCouponScopeError";
  }
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

/** Confirms scopeId actually refers to a row of the right kind in this
 * restaurant, the same cross-check pattern used for menu items' categoryId. */
async function assertScopeIsValid(
  tx: Tx,
  restaurantId: string,
  scope: string,
  scopeId: string | null | undefined
): Promise<void> {
  if (scope === "RESTAURANT" || !scopeId) return;

  if (scope === "BRANCH") {
    const [row] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, scopeId), eq(branches.restaurantId, restaurantId)))
      .limit(1);
    if (!row) throw new InvalidCouponScopeError();
  } else if (scope === "CATEGORY") {
    const [row] = await tx
      .select({ id: menuCategories.id })
      .from(menuCategories)
      .where(and(eq(menuCategories.id, scopeId), eq(menuCategories.restaurantId, restaurantId)))
      .limit(1);
    if (!row) throw new InvalidCouponScopeError();
  } else if (scope === "ITEM") {
    const [row] = await tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(eq(menuItems.id, scopeId), eq(menuItems.restaurantId, restaurantId)))
      .limit(1);
    if (!row) throw new InvalidCouponScopeError();
  }
}

export async function listCoupons(restaurantId: string): Promise<Coupon[]> {
  return withRlsContext({ restaurantId }, (tx) =>
    tx.select().from(coupons).where(eq(coupons.restaurantId, restaurantId)).orderBy(coupons.code)
  );
}

export async function getCouponById(restaurantId: string, couponId: string): Promise<Coupon> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [coupon] = await tx
      .select()
      .from(coupons)
      .where(and(eq(coupons.id, couponId), eq(coupons.restaurantId, restaurantId)))
      .limit(1);
    if (!coupon) throw new CouponNotFoundError();
    return coupon;
  });
}

export async function createCoupon(
  restaurantId: string,
  input: CreateCouponInput
): Promise<Coupon> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const code = normalizeCode(input.code);
    const scope = input.scope ?? "RESTAURANT";

    await assertScopeIsValid(tx, restaurantId, scope, input.scopeId ?? null);

    const [existing] = await tx
      .select({ id: coupons.id })
      .from(coupons)
      .where(and(eq(coupons.restaurantId, restaurantId), eq(coupons.code, code)))
      .limit(1);
    if (existing) throw new CouponCodeConflictError();

    const [coupon] = await tx
      .insert(coupons)
      .values({
        id: createId(),
        restaurantId,
        code,
        description: input.description ?? null,
        discountType: input.discountType,
        discountValue: input.discountValue,
        maxDiscountCents: input.maxDiscountCents ?? null,
        minOrderAmountCents: input.minOrderAmountCents ?? null,
        scope,
        scopeId: scope === "RESTAURANT" ? null : input.scopeId ?? null,
        usageLimit: input.usageLimit ?? null,
        startsAt: input.startsAt ?? null,
        endsAt: input.endsAt ?? null,
      })
      .returning();
    if (!coupon) throw new Error("Failed to create coupon");
    return coupon;
  });
}

export async function updateCoupon(
  restaurantId: string,
  couponId: string,
  input: UpdateCouponInput
): Promise<Coupon> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(coupons)
      .where(and(eq(coupons.id, couponId), eq(coupons.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new CouponNotFoundError();

    const nextScope = input.scope ?? existing.scope;
    const nextScopeId =
      input.scopeId !== undefined ? input.scopeId : existing.scopeId;
    if (input.scope !== undefined || input.scopeId !== undefined) {
      await assertScopeIsValid(tx, restaurantId, nextScope, nextScopeId);
    }

    const [updated] = await tx
      .update(coupons)
      .set({
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.discountType !== undefined ? { discountType: input.discountType } : {}),
        ...(input.discountValue !== undefined ? { discountValue: input.discountValue } : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.scope !== undefined && input.scope === "RESTAURANT"
          ? { scopeId: null }
          : input.scopeId !== undefined
            ? { scopeId: input.scopeId }
            : {}),
        ...(input.maxDiscountCents !== undefined
          ? { maxDiscountCents: input.maxDiscountCents }
          : {}),
        ...(input.minOrderAmountCents !== undefined
          ? { minOrderAmountCents: input.minOrderAmountCents }
          : {}),
        ...(input.usageLimit !== undefined ? { usageLimit: input.usageLimit } : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(coupons.id, couponId))
      .returning();
    if (!updated) throw new CouponNotFoundError();
    return updated;
  });
}

/** Hard delete. Safe because Phase 4 has no coupon_redemptions table yet
 * (see the schema.ts comment above `coupons`) -- there is nothing that
 * references a coupon row that would be orphaned by removing it. */
export async function deleteCoupon(restaurantId: string, couponId: string): Promise<void> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: coupons.id })
      .from(coupons)
      .where(and(eq(coupons.id, couponId), eq(coupons.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new CouponNotFoundError();
    await tx.delete(coupons).where(eq(coupons.id, couponId));
  });
}

/** Restaurant-scoped, case-insensitive lookup for the guest-facing "apply a
 * coupon" flow. Returns null (never throws) for anything that shouldn't be
 * appliable -- unknown code, inactive, or outside its active window -- so
 * the caller can surface one consistent "not valid" message either way,
 * rather than confirming to a guest which specific reason applied. */
export async function findApplicableCouponByCode(
  restaurantId: string,
  code: string
): Promise<Coupon | null> {
  const normalized = normalizeCode(code);
  const now = new Date();
  return withRlsContext({ restaurantId }, async (tx) => {
    const [coupon] = await tx
      .select()
      .from(coupons)
      .where(and(eq(coupons.restaurantId, restaurantId), eq(coupons.code, normalized)))
      .limit(1);
    if (!coupon || !coupon.isActive) return null;
    if (coupon.startsAt && coupon.startsAt > now) return null;
    if (coupon.endsAt && coupon.endsAt < now) return null;
    return coupon;
  });
}

export interface CartLineForCoupon {
  menuItemId: string;
  categoryId: string;
  lineSubtotalCents: number;
}

export interface CouponEvaluation {
  eligible: boolean;
  reason?: string;
  discountCents: number;
}

/**
 * Pure computation, no DB access: given a coupon and the cart it's being
 * applied to, decides whether it's eligible and how much it discounts.
 * Kept separate from findApplicableCouponByCode so it's independently
 * testable against fixed cart data, and so the admin UI can reuse it for a
 * "preview" without needing a real guest cart.
 */
export function evaluateCoupon(
  coupon: Coupon,
  branchId: string,
  lines: CartLineForCoupon[],
  cartSubtotalCents: number
): CouponEvaluation {
  if (coupon.minOrderAmountCents && cartSubtotalCents < coupon.minOrderAmountCents) {
    return {
      eligible: false,
      reason: `This coupon needs a minimum order of ${(coupon.minOrderAmountCents / 100).toFixed(2)}`,
      discountCents: 0,
    };
  }

  let eligibleSubtotalCents = cartSubtotalCents;
  if (coupon.scope === "BRANCH") {
    eligibleSubtotalCents = coupon.scopeId === branchId ? cartSubtotalCents : 0;
  } else if (coupon.scope === "CATEGORY") {
    eligibleSubtotalCents = lines
      .filter((l) => l.categoryId === coupon.scopeId)
      .reduce((sum, l) => sum + l.lineSubtotalCents, 0);
  } else if (coupon.scope === "ITEM") {
    eligibleSubtotalCents = lines
      .filter((l) => l.menuItemId === coupon.scopeId)
      .reduce((sum, l) => sum + l.lineSubtotalCents, 0);
  }

  if (eligibleSubtotalCents <= 0) {
    return {
      eligible: false,
      reason: "This coupon does not apply to anything in your cart",
      discountCents: 0,
    };
  }

  let discountCents: number;
  if (coupon.discountType === "PERCENT") {
    discountCents = Math.floor((eligibleSubtotalCents * coupon.discountValue) / 10_000);
    if (coupon.maxDiscountCents != null) {
      discountCents = Math.min(discountCents, coupon.maxDiscountCents);
    }
  } else {
    discountCents = coupon.discountValue;
  }
  // A discount can never exceed what it's scoped to, or the cart itself.
  discountCents = Math.min(discountCents, eligibleSubtotalCents, cartSubtotalCents);

  return { eligible: true, discountCents };
}
