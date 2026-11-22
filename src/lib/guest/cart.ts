import { eq, and, inArray } from "drizzle-orm";
import { withRlsContext } from "@/db/client";
import { menuItems, menuItemVariants, menuAddons } from "@/db/schema";
import { resolveTableByToken, type ResolvedTable } from "@/lib/guest/resolve";
import { findApplicableCouponByCode, evaluateCoupon } from "@/lib/coupons/service";
import type { PriceCartInput } from "@/lib/validation/guest";

export class MenuItemUnavailableError extends Error {
  constructor(public readonly itemName: string) {
    super(`${itemName} is not available right now`);
    this.name = "MenuItemUnavailableError";
  }
}

export class VariantRequiredError extends Error {
  constructor(public readonly itemName: string) {
    super(`Please choose a size/option for ${itemName}`);
    this.name = "VariantRequiredError";
  }
}

export class InvalidSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSelectionError";
  }
}

export interface PricedCartLine {
  menuItemId: string;
  name: string;
  categoryId: string;
  variantId: string | null;
  variantName: string | null;
  addonIds: string[];
  addonNames: string[];
  // Per-add-on prices, index-aligned with addonIds/addonNames. Needed so an
  // order can snapshot what each add-on cost at order time (Phase 5) rather
  // than only the combined unit price.
  addonPriceCents: number[];
  quantity: number;
  unitPriceCents: number;
  lineSubtotalCents: number;
  notes: string | null;
}

export interface PricedCart {
  restaurant: { id: string; name: string; slug: string };
  branch: { id: string; name: string };
  table: { id: string; name: string };
  lines: PricedCartLine[];
  subtotalCents: number;
  taxCents: number;
  discountCents: number;
  totalCents: number;
  coupon: { code: string; discountCents: number } | null;
  couponError: string | null;
}

/**
 * The one place cart totals are computed. The client sends only ids and
 * quantities (see priceCartSchema) -- every price, tax amount, and discount
 * here is read fresh from the database, never trusted from the request
 * body, per the non-negotiable in ARCHITECTURE.md §1 ("the server is the
 * only source of truth for prices, totals, payment state, and
 * authorization"). No order is created or persisted -- that's Phase 5 (see
 * the schema.ts comment above `coupons`); this only prices a cart so a
 * guest can see an accurate total before checkout exists.
 */
export async function priceCart(slug: string, input: PriceCartInput): Promise<PricedCart> {
  const resolved: ResolvedTable = await resolveTableByToken(slug, input.tableToken);
  const { restaurant, branch, table } = resolved;

  // Looked up before the main transaction (rather than nested inside it)
  // so this only ever opens one transaction at a time, matching every
  // other service module's single-withRlsContext-call shape.
  const coupon = input.couponCode
    ? await findApplicableCouponByCode(restaurant.id, input.couponCode)
    : null;

  return withRlsContext({ restaurantId: restaurant.id }, async (tx) => {
    const itemIds = [...new Set(input.items.map((i) => i.menuItemId))];
    const itemRows = await tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.restaurantId, restaurant.id), inArray(menuItems.id, itemIds)));
    const itemsById = new Map(itemRows.map((i) => [i.id, i]));

    const variantRows = await tx
      .select()
      .from(menuItemVariants)
      .where(
        and(
          eq(menuItemVariants.restaurantId, restaurant.id),
          inArray(menuItemVariants.menuItemId, itemIds)
        )
      );
    const variantsByItem = new Map<string, (typeof menuItemVariants.$inferSelect)[]>();
    for (const v of variantRows) {
      variantsByItem.set(v.menuItemId, [...(variantsByItem.get(v.menuItemId) ?? []), v]);
    }

    const addonRows = await tx
      .select()
      .from(menuAddons)
      .where(
        and(eq(menuAddons.restaurantId, restaurant.id), inArray(menuAddons.menuItemId, itemIds))
      );
    const addonsByItem = new Map<string, (typeof menuAddons.$inferSelect)[]>();
    for (const a of addonRows) {
      addonsByItem.set(a.menuItemId, [...(addonsByItem.get(a.menuItemId) ?? []), a]);
    }

    const lines: PricedCartLine[] = input.items.map((line) => {
      const item = itemsById.get(line.menuItemId);
      if (!item || !item.isActive) {
        throw new InvalidSelectionError("One of the items in your cart is no longer on the menu");
      }
      if (!item.isAvailable) {
        throw new MenuItemUnavailableError(item.name);
      }

      const availableVariants = (variantsByItem.get(item.id) ?? []).filter((v) => v.isActive);
      let variant: (typeof menuItemVariants.$inferSelect) | null = null;
      if (availableVariants.length > 0) {
        if (!line.variantId) throw new VariantRequiredError(item.name);
        variant = availableVariants.find((v) => v.id === line.variantId) ?? null;
        if (!variant) {
          throw new InvalidSelectionError(`That option is not available for ${item.name}`);
        }
      } else if (line.variantId) {
        throw new InvalidSelectionError(`${item.name} does not have selectable options`);
      }

      const availableAddons = (addonsByItem.get(item.id) ?? []).filter((a) => a.isActive);
      const requestedAddonIds = [...new Set(line.addonIds ?? [])];
      const chosenAddons = requestedAddonIds.map((addonId) => {
        const addon = availableAddons.find((a) => a.id === addonId);
        if (!addon) {
          throw new InvalidSelectionError(`That add-on is not available for ${item.name}`);
        }
        return addon;
      });

      const baseUnitPriceCents = variant ? variant.priceCents : item.priceCents;
      const addonUnitPriceCents = chosenAddons.reduce((sum, a) => sum + a.priceCents, 0);
      const unitPriceCents = baseUnitPriceCents + addonUnitPriceCents;
      const lineSubtotalCents = unitPriceCents * line.quantity;

      return {
        menuItemId: item.id,
        name: item.name,
        categoryId: item.categoryId,
        variantId: variant?.id ?? null,
        variantName: variant?.name ?? null,
        addonIds: chosenAddons.map((a) => a.id),
        addonNames: chosenAddons.map((a) => a.name),
        addonPriceCents: chosenAddons.map((a) => a.priceCents),
        quantity: line.quantity,
        unitPriceCents,
        lineSubtotalCents,
        notes: line.notes ?? null,
      };
    });

    const subtotalCents = lines.reduce((sum, l) => sum + l.lineSubtotalCents, 0);

    // Tax is computed per line from the item's own rate. A null rate means
    // "no item-level override" -- there is no restaurant-level default rate
    // in the schema yet, so it's treated as 0% for now, a known
    // simplification recorded in ARCHITECTURE.md alongside the other Phase
    // 4 scope notes.
    const taxCents = input.items.reduce((sum, line, idx) => {
      const item = itemsById.get(line.menuItemId);
      const bps = item?.taxRateBasisPoints ?? 0;
      return sum + Math.floor((lines[idx]!.lineSubtotalCents * bps) / 10_000);
    }, 0);

    let discountCents = 0;
    let couponResult: PricedCart["coupon"] = null;
    let couponError: string | null = null;

    if (input.couponCode) {
      if (!coupon) {
        couponError = "That coupon code is not valid";
      } else {
        const evaluation = evaluateCoupon(
          coupon,
          branch.id,
          lines.map((l) => ({
            menuItemId: l.menuItemId,
            categoryId: l.categoryId,
            lineSubtotalCents: l.lineSubtotalCents,
          })),
          subtotalCents
        );
        if (evaluation.eligible) {
          discountCents = evaluation.discountCents;
          couponResult = { code: coupon.code, discountCents };
        } else {
          couponError = evaluation.reason ?? "That coupon code is not valid for this order";
        }
      }
    }

    const totalCents = Math.max(0, subtotalCents - discountCents + taxCents);

    return {
      restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
      branch: { id: branch.id, name: branch.name },
      table: { id: table.id, name: table.name },
      lines,
      subtotalCents,
      taxCents,
      discountCents,
      totalCents,
      coupon: couponResult,
      couponError,
    };
  });
}
