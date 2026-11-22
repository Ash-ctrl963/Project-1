import { z } from "zod";

export const cartItemSchema = z.object({
  menuItemId: z.string().min(1),
  // Required if and only if the item has variants -- checked in
  // src/lib/guest/cart.ts against the live menu, not here, since that
  // depends on data this schema can't see.
  variantId: z.string().min(1).optional(),
  addonIds: z.array(z.string().min(1)).max(20).optional(),
  quantity: z.number().int().min(1).max(50),
  notes: z.string().trim().max(300).optional(),
});

export const priceCartSchema = z.object({
  // Re-sent and re-validated on every pricing request (not just once at
  // page load) so a table that's deactivated or re-tokenized mid-session
  // can't keep pricing against a stale session -- see resolveTableByToken.
  tableToken: z.string().min(1),
  items: z.array(cartItemSchema).min(1).max(50),
  couponCode: z.string().trim().min(1).max(24).optional(),
});

export type CartItemInput = z.infer<typeof cartItemSchema>;
export type PriceCartInput = z.infer<typeof priceCartSchema>;
