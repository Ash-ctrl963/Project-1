import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext } from "@/db/client";
import { branches } from "@/db/schema";
import type { CreateBranchInput, UpdateBranchInput } from "@/lib/validation/branches";

export class BranchNameConflictError extends Error {
  constructor() {
    super("A branch with this name already exists for this restaurant");
    this.name = "BranchNameConflictError";
  }
}

export class BranchNotFoundError extends Error {
  constructor() {
    super("Branch not found");
    this.name = "BranchNotFoundError";
  }
}

export async function listBranches(restaurantId: string) {
  return withRlsContext({ restaurantId }, (tx) =>
    tx.select().from(branches).where(eq(branches.restaurantId, restaurantId))
  );
}

export async function createBranch(restaurantId: string, input: CreateBranchInput) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.restaurantId, restaurantId), eq(branches.name, input.name)))
      .limit(1);
    if (existing) throw new BranchNameConflictError();

    const [branch] = await tx
      .insert(branches)
      .values({
        id: createId(),
        restaurantId,
        name: input.name,
        address: input.address ?? null,
        timezone: input.timezone ?? "Asia/Kolkata",
      })
      .returning();
    if (!branch) throw new Error("Failed to create branch");
    return branch;
  });
}

export async function updateBranch(
  restaurantId: string,
  branchId: string,
  input: UpdateBranchInput
) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new BranchNotFoundError();

    if (input.name && input.name !== existing.name) {
      const [conflict] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.restaurantId, restaurantId), eq(branches.name, input.name)))
        .limit(1);
      if (conflict) throw new BranchNameConflictError();
    }

    const [updated] = await tx
      .update(branches)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(branches.id, branchId))
      .returning();
    if (!updated) throw new BranchNotFoundError();
    return updated;
  });
}
