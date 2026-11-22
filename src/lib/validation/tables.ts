import { z } from "zod";
import { tableStatusEnum } from "@/db/schema";

export const createTableSchema = z.object({
  branchId: z.string().min(1),
  name: z.string().trim().min(1).max(60),
  capacity: z.number().int().positive().max(200).optional(),
  section: z.string().trim().max(80).optional(),
});

export const updateTableSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  capacity: z.number().int().positive().max(200).nullable().optional(),
  section: z.string().trim().max(80).nullable().optional(),
  status: z.enum(tableStatusEnum.enumValues).optional(),
  isActive: z.boolean().optional(),
});

export type CreateTableInput = z.infer<typeof createTableSchema>;
export type UpdateTableInput = z.infer<typeof updateTableSchema>;
