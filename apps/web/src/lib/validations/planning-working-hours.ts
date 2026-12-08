import { z } from "zod";

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, "Expected HH:mm");

export const workingHoursSchema = z
  .object({
    days: z.array(z.number().int().min(0).max(6)).max(7),
    start: timeSchema,
    end: timeSchema,
  })
  .refine((value) => value.start < value.end, {
    message: "The end must be after the start",
    path: ["end"],
  })
  .transform((value) => ({ ...value, days: [...new Set(value.days)].sort() }));

export type WorkingHoursInput = z.input<typeof workingHoursSchema>;
