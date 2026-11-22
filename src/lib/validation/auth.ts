import { z } from "zod";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password";

// Registration in Phase 1 always creates a brand-new Restaurant with the
// registering user as its RESTAURANT_OWNER. Joining an existing restaurant
// as staff is an invite-based flow added in a later phase (it requires an
// existing owner/manager to issue the invite) -- deliberately out of scope
// here to avoid a self-serve path into someone else's tenant.
export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(255),
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .max(128),
  restaurantName: z.string().trim().min(2).max(120),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1).max(128),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
