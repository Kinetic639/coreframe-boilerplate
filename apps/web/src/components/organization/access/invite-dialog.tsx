"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, Send } from "lucide-react";
import { ACCESS_MODULES } from "@repo/contracts/access-levels";
import { isAccessModuleInPlan } from "@repo/domain/access-levels";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  useCreateInvitationMutation,
  useGrantableRolesQuery,
  useSeatStatusQuery,
} from "@/hooks/queries/organization";
import { useRoleDisplayName } from "@/hooks/use-role-display-name";
import type { OrgBranch, OrgRole } from "@/server/services/organization.service";
import { useAccessLabels } from "./use-access-labels";
import { defaultRole, givableRoles, roleAccess, roleApps } from "./role-access";
import type { PlanInfo } from "./role-editor";

interface InviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: OrgRole[];
  branches: OrgBranch[];
  plan: PlanInfo | null;
}

const ERROR_KEYS = [
  "DUPLICATE_PENDING",
  "ALREADY_MEMBER",
  "ALREADY_IN_ORG",
  "SELF_INVITE",
  "UNAUTHORIZED",
  "INVALID_EMAIL",
  "SEAT_LIMIT",
] as const;

/**
 * Invite one person: who, which role (one, with a sentence on what it gives)
 * and where (the whole organization or chosen branches). Roles the inviter
 * may not give are shown but locked, with the reason.
 */
export function InviteDialog({ open, onOpenChange, roles, branches, plan }: InviteDialogProps) {
  const t = useTranslations("modules.organizationManagement.access");
  const tInv = useTranslations("adminInvitations");
  const labels = useAccessLabels();
  const roleLabel = useRoleDisplayName();

  const list = useMemo(() => givableRoles(roles), [roles]);
  const fallback = defaultRole(list) ?? list[0];
  const activeBranches = branches.filter((b) => !b.deleted_at);

  const grantable = useGrantableRolesQuery(null, open);
  const seats = useSeatStatusQuery(open);
  const createMutation = useCreateInvitationMutation();

  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [roleId, setRoleId] = useState<string>(fallback?.id ?? "");
  const [where, setWhere] = useState<"org" | "branches">("org");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setEmail("");
      setFirstName("");
      setLastName("");
      setRoleId(fallback?.id ?? "");
      setWhere("org");
      setBranchIds([]);
      setError(null);
    }
    // Reset only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const allowed = new Set(grantable.data ?? []);
  const locked = (role: OrgRole) => grantable.isSuccess && !allowed.has(role.id);
  const role = list.find((r) => r.id === roleId) ?? null;
  const canBranch = role ? role.scope_type !== "org" : false;
  const apps = role ? roleApps(role) : { erp: false, requests: false };
  const seat = seats.data;
  const full = !!seat && seat.limit >= 0 && seat.used >= seat.limit && apps.erp;
  const outOfPlan = role
    ? ACCESS_MODULES.filter(
        (m) => roleAccess(role).access[m.key] && !isAccessModuleInPlan(m.key, plan?.modules ?? null)
      )
    : [];
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const branchMissing = where === "branches" && branchIds.length === 0;
  const pending = createMutation.isPending;

  const submit = () => {
    if (!emailOk || !role || locked(role) || branchMissing || full) return;
    setError(null);
    const role_assignments =
      where === "branches" && canBranch
        ? branchIds.map((id) => ({ role_id: role.id, scope: "branch" as const, scope_id: id }))
        : [{ role_id: role.id, scope: "org" as const, scope_id: null }];
    createMutation.mutate(
      {
        email: email.trim(),
        invited_first_name: firstName.trim() || null,
        invited_last_name: lastName.trim() || null,
        role_assignments,
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (err: Error) => {
          const key = (ERROR_KEYS as readonly string[]).includes(err.message) ? err.message : null;
          if (key === "SEAT_LIMIT") setError(t("invite.seatLimit", { limit: seat?.limit ?? 0 }));
          else if (key) setError(tInv(`inviteErrors.${key}` as Parameters<typeof tInv>[0]));
          else if (err.message?.startsWith("ROLE_GRANT_NOT_ALLOWED")) setError(t("invite.locked"));
          else setError(tInv("inviteErrors.UNKNOWN"));
        },
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="px-6 pb-3 pt-5">
          <DialogTitle>{t("invite.title")}</DialogTitle>
          <DialogDescription>{t("invite.subtitle")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 pb-5">
            <div className="grid gap-1.5">
              <Label htmlFor="invite-email">{t("invite.email")}</Label>
              <Input
                id="invite-email"
                type="email"
                autoComplete="off"
                value={email}
                disabled={pending}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="invite-first">{t("invite.firstName")}</Label>
                <Input
                  id="invite-first"
                  value={firstName}
                  maxLength={100}
                  disabled={pending}
                  onChange={(e) => setFirstName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="invite-last">{t("invite.lastName")}</Label>
                <Input
                  id="invite-last"
                  value={lastName}
                  maxLength={100}
                  disabled={pending}
                  onChange={(e) => setLastName(e.target.value)}
                />
              </div>
            </div>

            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t("invite.role")}</legend>
              <RadioGroup
                value={roleId}
                onValueChange={(v) => {
                  setRoleId(v);
                  setError(null);
                }}
                className="grid gap-2"
              >
                {list.map((r) => {
                  const off = locked(r);
                  const on = r.id === roleId;
                  const a = roleApps(r);
                  const appsText =
                    [a.erp ? t("apps.erp") : null, a.requests ? t("apps.requests") : null]
                      .filter(Boolean)
                      .join(" · ") || t("apps.none");
                  return (
                    <label
                      key={r.id}
                      htmlFor={`invite-role-${r.id}`}
                      className={cn(
                        "flex cursor-pointer gap-3 rounded-md border p-3 text-left",
                        on
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "hover:bg-muted/40",
                        off && "cursor-not-allowed opacity-60"
                      )}
                    >
                      <RadioGroupItem
                        id={`invite-role-${r.id}`}
                        value={r.id}
                        disabled={off || pending}
                        className="mt-0.5"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{roleLabel(r.name)}</span>
                          {r.id === fallback?.id ? (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                              {t("invite.default")}
                            </span>
                          ) : null}
                          <span className="ml-auto text-xs text-muted-foreground">{appsText}</span>
                        </span>
                        {r.description ? (
                          <span className="mt-0.5 block text-sm text-muted-foreground">
                            {r.description}
                          </span>
                        ) : null}
                        {off ? (
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {t("invite.locked")}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </RadioGroup>
            </fieldset>

            {role ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
                <span className="font-medium">{roleLabel(role.name)}: </span>
                {labels.summary(roleAccess(role).access) || t("apps.none")}
                {outOfPlan.length ? (
                  <span className="mt-1 block text-xs">
                    {t("invite.outOfPlan", {
                      plan: plan?.name ?? "",
                      modules: outOfPlan.map((m) => labels.module(m.key)).join(", "),
                    })}
                  </span>
                ) : null}
              </div>
            ) : null}

            {canBranch && activeBranches.length > 0 ? (
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">{t("invite.where")}</legend>
                <RadioGroup
                  value={where}
                  onValueChange={(v) => setWhere(v as "org" | "branches")}
                  className="grid gap-2"
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="invite-where-org" value="org" />
                    <Label htmlFor="invite-where-org" className="font-normal">
                      {t("invite.wholeOrg")}
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem id="invite-where-branches" value="branches" />
                    <Label htmlFor="invite-where-branches" className="font-normal">
                      {t("invite.someBranches")}
                    </Label>
                  </div>
                </RadioGroup>
                {where === "branches" ? (
                  <div className="ml-6 flex flex-wrap gap-x-4 gap-y-2">
                    {activeBranches.map((b) => (
                      <div key={b.id} className="flex items-center gap-2">
                        <Checkbox
                          id={`invite-branch-${b.id}`}
                          checked={branchIds.includes(b.id)}
                          onCheckedChange={(on) =>
                            setBranchIds((ids) =>
                              on === true ? [...ids, b.id] : ids.filter((x) => x !== b.id)
                            )
                          }
                        />
                        <Label htmlFor={`invite-branch-${b.id}`} className="font-normal">
                          {b.name}
                        </Label>
                      </div>
                    ))}
                    {branchMissing ? (
                      <p className="w-full text-xs text-muted-foreground">
                        {t("invite.pickBranch")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </fieldset>
            ) : null}

            {full ? (
              <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t("invite.seatLimit", { limit: seat?.limit ?? 0 })}
              </p>
            ) : null}
            {error ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter className="border-t px-6 py-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending || !emailOk || !role || locked(role) || branchMissing || full}
            >
              <Send className="mr-2 size-4" aria-hidden />
              {pending ? t("invite.sending") : t("invite.send")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
