import { z } from "zod";
import { RESOURCE_KINDS } from "@/lib/types/planning-resources";

export const saveResourceSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  kind: z.enum(RESOURCE_KINDS),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Expected hex color")
    .nullable()
    .optional(),
  description: z.string().trim().max(500).nullable().optional(),
});

export const resourceIdSchema = z.object({ id: z.string().uuid() });

export const setResourceActiveSchema = z.object({
  id: z.string().uuid(),
  isActive: z.boolean(),
});

export const listResourcesSchema = z
  .object({ includeInactive: z.boolean().optional().default(false) })
  .optional()
  .default({ includeInactive: false });

export type SaveResourceInput = z.infer<typeof saveResourceSchema>;
export type ResourceIdInput = z.infer<typeof resourceIdSchema>;
export type SetResourceActiveInput = z.infer<typeof setResourceActiveSchema>;
export type ListResourcesInput = z.input<typeof listResourcesSchema>;
