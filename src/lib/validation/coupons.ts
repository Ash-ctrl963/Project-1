import { z } from "zod";
import { couponDiscountTypeEnum, couponScopeEnum } from "@/db/schema";

// Same integer-cents rationale as menu pricing (src/lib/validation/menu.ts)
// -- never a client-sent float.
const priceCents = z.number().int().nonnegative().max(10_000_000);
const percentBasisPoints = z.number().int().min(1).max(10_000); // 0.01%-100%

// Coupon codes are matched case-insensitively (normalized to uppercase
// server-side), and kept short/plain so they're easy to type or read off a
// printed table tent.
const code = z
  .string()
  .trim()
  .min(3)
  .max(24)
  .regex(/^[A-Za-z0-9_-]+$/, "Coupon codes may only contain letters, numbers, - and _");

const scope = z.enum(couponScopeEnum.enumValues);

const baseCouponFields = {
  description: z.string().trim().max(300).optional(),
  maxDiscountCents: priceCents.optional(),
  minOrderAmountCents: priceCents.optional(),
  usageLimit: z.number().int().positive().max(1_000_000).optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional(),
};

/**
 * scope + scopeId are validated together: RESTAURANT must not carry a
 * scopeId (there's nothing to narrow); every other scope requires one
 * (checked for actually belonging to this restaurant in the service layer,
 * the same way menu item creation cross-checks categoryId).
 */
function refineScope<T extends { scope?: string; scopeId?: string }>(val: T, ctx: z.RefinementCtx) {
  if (val.scope === "RESTAURANT" && val.scopeId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "scopeId must be omitted when scope is RESTAURANT",
      path: ["scopeId"],
    });
  }
  if (val.scope && val.scope !== "RESTAURANT" && !val.scopeId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "scopeId is required for this scope",
      path: ["scopeId"],
    });
  }
}

export const createCouponSchema = z
  .object({
    code,
    discountType: z.enum(couponDiscountTypeEnum.enumValues),
    // Interpreted per discountType: PERCENT -> basis points, FIXED -> price_cents.
    discountValue: z.number().int().positive(),
    scope: scope.optional(),
    scopeId: z.string().min(1).optional(),
    ...baseCouponFields,
  })
  .superRefine((val, ctx) => {
    refineScope(val, ctx);
    if (val.discountType === "PERCENT") {
      const parsed = percentBasisPoints.safeParse(val.discountValue);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "discountValue must be basis points between 1 and 10000 for PERCENT coupons",
          path: ["discountValue"],
        });
      }
    } else {
      const parsed = priceCents.safeParse(val.discountValue);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "discountValue must be a non-negative price_cents amount for FIXED coupons",
          path: ["discountValue"],
        });
      }
    }
    if (val.startsAt && val.endsAt && val.endsAt <= val.startsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "endsAt must be after startsAt",
        path: ["endsAt"],
      });
    }
  });

export const updateCouponSchema = z
  .object({
    description: z.string().trim().max(300).nullable().optional(),
    discountType: z.enum(couponDiscountTypeEnum.enumValues).optional(),
    discountValue: z.number().int().positive().optional(),
    scope: scope.optional(),
    scopeId: z.string().min(1).nullable().optional(),
    maxDiscountCents: priceCents.nullable().optional(),
    minOrderAmountCents: priceCents.nullable().optional(),
    usageLimit: z.number().int().positive().max(1_000_000).nullable().optional(),
    startsAt: z.coerce.date().nullable().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.scope) refineScope(val as { scope?: string; scopeId?: string }, ctx);
    if (val.startsAt && val.endsAt && val.endsAt <= val.startsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "endsAt must be after startsAt",
        path: ["endsAt"],
      });
    }
  });

/** What a guest submits at checkout to apply a coupon to their cart. */
export const applyCouponSchema = z.object({
  code: code,
});

export type CreateCouponInput = z.infer<typeof createCouponSchema>;
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;
