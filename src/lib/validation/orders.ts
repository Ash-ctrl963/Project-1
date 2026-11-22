import { z } from "zod";
import { orderStatusEnum } from "@/db/schema";
import { priceCartSchema } from "@/lib/validation/guest";

/**
 * Placing an order reuses the exact cart shape from Phase 4 -- ids and
 * quantities only, never prices or totals. That's deliberate: the checkout
 * request body is structurally incapable of carrying a price, so there is
 * nothing for the server to mistakenly trust (ARCHITECTURE.md §1).
 *
 * Guest contact details are all optional, per the brief's "do NOT force
 * account creation" and its data-minimisation note.
 */
export const placeOrderSchema = priceCartSchema.extend({
  customerName: z.string().trim().min(1).max(120).optional(),
  customerPhone: z.string().trim().min(4).max(20).optional(),
  customerEmail: z.string().trim().toLowerCase().email().max(255).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(orderStatusEnum.enumValues),
  note: z.string().trim().max(300).optional(),
});

export const trackingTokenSchema = z.string().trim().min(16).max(128);

export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
