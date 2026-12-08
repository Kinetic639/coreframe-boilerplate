import { z } from "zod";
import { ABSENCE_KINDS } from "@/lib/types/planning-absences";

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date");

export const listAbsencesSchema = z
  .object({ rangeStart: dateOnly, rangeEnd: dateOnly })
  .refine((value) => value.rangeEnd >= value.rangeStart, { message: "Invalid range" });
export type ListAbsencesInput = z.infer<typeof listAbsencesSchema>;

export const saveAbsenceSchema = z
  .object({
    id: z.string().uuid().optional(),
    userId: z.string().uuid(),
    kind: z.enum(ABSENCE_KINDS),
    startDate: dateOnly,
    endDate: dateOnly,
    note: z.string().trim().max(500).optional().nullable(),
  })
  .refine((value) => value.endDate >= value.startDate, {
    message: "End date is before start date",
    path: ["endDate"],
  });
export type SaveAbsenceInput = z.infer<typeof saveAbsenceSchema>;

export const absenceIdSchema = z.object({ id: z.string().uuid() });
export type AbsenceIdInput = z.infer<typeof absenceIdSchema>;
