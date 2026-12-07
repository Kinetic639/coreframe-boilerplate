export const ABSENCE_KINDS = ["vacation", "sick", "business_trip", "other"] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];
export type AbsenceStatus = "requested" | "approved";

export interface PlanningAbsence {
  id: string;
  userId: string;
  kind: AbsenceKind;
  /** yyyy-MM-dd, both days included. */
  startDate: string;
  endDate: string;
  status: AbsenceStatus;
  note: string | null;
  approvedBy: string | null;
  createdBy: string | null;
}
