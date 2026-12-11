"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTransferOwnershipMutation } from "@/hooks/queries/organization";
import { useRouter } from "@/i18n/navigation";

interface TransferOwnershipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgName: string;
  candidates: { userId: string; name: string }[];
}

/**
 * The owner hands the organization to another member. They confirm by
 * typing the organization's name and stay on as Administrator.
 */
export function TransferOwnershipDialog({
  open,
  onOpenChange,
  orgName,
  candidates,
}: TransferOwnershipDialogProps) {
  const t = useTranslations("modules.organizationManagement.access");
  const router = useRouter();
  const transfer = useTransferOwnershipMutation();
  const [userId, setUserId] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUserId("");
      setTyped("");
      setError(null);
    }
  }, [open]);

  const matches = typed.trim().toLowerCase() === orgName.trim().toLowerCase();
  const target = candidates.find((c) => c.userId === userId);

  const submit = () => {
    if (!userId || !matches) return;
    transfer.mutate(
      { userId, confirmName: typed },
      {
        onSuccess: () => {
          onOpenChange(false);
          router.refresh();
        },
        onError: (err: Error) => setError(err.message || t("transfer.failed")),
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("transfer.title")}</DialogTitle>
          <DialogDescription>{t("transfer.body")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="transfer-to">{t("transfer.to")}</Label>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger id="transfer-to">
                <SelectValue placeholder={t("transfer.pick")} />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((c) => (
                  <SelectItem key={c.userId} value={c.userId}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="transfer-confirm">{t("transfer.typeName", { name: orgName })}</Label>
            <Input
              id="transfer-confirm"
              value={typed}
              autoComplete="off"
              onChange={(e) => {
                setTyped(e.target.value);
                setError(null);
              }}
            />
          </div>
          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={!userId || !matches || transfer.isPending}
            >
              {target ? t("transfer.confirmTo", { name: target.name }) : t("transfer.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
