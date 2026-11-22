import { z } from "zod";

// Money is validated as an integer count of the smallest currency unit
// (see the comment atop src/db/schema.ts's menu section) -- a client would
// send e.g. 24900 for ₹249.00, never a float, so there is nothing to round.
const priceCents = z.number().int().nonnegative().max(10_000_000); // ₹1,00,000 ceiling, sanity bound not a business rule
const taxRateBasisPoints = z.number().int().min(0).max(10_000); // 0–100%

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional(),
  sortOrder: z.number().int().optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const createMenuItemSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  priceCents,
  imageUrl: z.string().trim().url().max(2048).optional(),
  isVegetarian: z.boolean().optional(),
  dietaryTags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  isAvailable: z.boolean().optional(),
  isPopular: z.boolean().optional(),
  prepTimeMinutes: z.number().int().positive().max(600).optional(),
  taxRateBasisPoints: taxRateBasisPoints.optional(),
  sortOrder: z.number().int().optional(),
});

export const updateMenuItemSchema = z.object({
  categoryId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  priceCents: priceCents.optional(),
  imageUrl: z.string().trim().url().max(2048).nullable().optional(),
  isVegetarian: z.boolean().optional(),
  dietaryTags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  isAvailable: z.boolean().optional(),
  isPopular: z.boolean().optional(),
  prepTimeMinutes: z.number().int().positive().max(600).nullable().optional(),
  taxRateBasisPoints: taxRateBasisPoints.nullable().optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const createVariantSchema = z.object({
  name: z.string().trim().min(1).max(60),
  priceCents,
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export const updateVariantSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  priceCents: priceCents.optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export const createAddonSchema = z.object({
  name: z.string().trim().min(1).max(60),
  priceCents: priceCents.optional(),
  sortOrder: z.number().int().optional(),
});

export const updateAddonSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  priceCents: priceCents.optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;
export type CreateVariantInput = z.infer<typeof createVariantSchema>;
export type UpdateVariantInput = z.infer<typeof updateVariantSchema>;
export type CreateAddonInput = z.infer<typeof createAddonSchema>;
export type UpdateAddonInput = z.infer<typeof updateAddonSchema>;
