import { z } from "zod";
import { staffRequestTypeEnum, staffRequestStatusEnum } from "@/db/schema";

const note = z.string().trim().max(300).optional();

/** Guest at a table (QR link): the table token identifies where. */
export const createStaffRequestSchema = z.object({
  tableToken: z.string().trim().min(8).max(128),
  type: z.enum(staffRequestTypeEnum.enumValues),
  note,
});

/** Guest on an order tracking page: the tracking token identifies where. */
export const createTrackedStaffRequestSchema = z.object({
  type: z.enum(staffRequestTypeEnum.enumValues),
  note,
});

export const updateStaffRequestStatusSchema = z.object({
  status: z.enum(staffRequestStatusEnum.enumValues),
});

export type CreateStaffRequestInput = z.infer<typeof createStaffRequestSchema>;
export type UpdateStaffRequestStatusInput = z.infer<typeof updateStaffRequestStatusSchema>;
