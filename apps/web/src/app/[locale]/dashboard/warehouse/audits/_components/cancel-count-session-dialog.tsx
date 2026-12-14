"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCancelCountSessionMutation } from "@/hooks/queries/warehouse/audits";

interface CancelCountSessionDialogProps {
  sessionId: string;
  countNumber: string;
}

/**
 * Cancels a stock count that is not approved yet. A reason is required; it
 * is kept on the session together with who cancelled it and when
 * (inventory_cancel_count_session). Nothing is posted.
 */
export function CancelCountSessionDialog({
  sessionId,
  countNumber,
}: CancelCountSessionDialogProps) {
  const t = useTranslations("warehouseInventory.audits.dashboard");
  const cancelSession = useCancelCountSessionMutation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();

  function handleConfirm() {
    if (!trimmed) return;
    cancelSession.mutate(
      { id: sessionId, reason: trimmed },
      {
        onSuccess: () => {
          setOpen(false);
          setReason("");
        },
      }
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="uppercase text-muted-foreground">
          <XCircle size={12} className="mr-1" />
          {t("cancelSession")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("cancelTitle", { number: countNumber })}</DialogTitle>
          <DialogDescription>{t("cancelDescription")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={`cancel-reason-${sessionId}`}>{t("cancelReasonLabel")}</Label>
          <Textarea
            id={`cancel-reason-${sessionId}`}
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t("cancelReasonPlaceholder")}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancelBack")}
          </Button>
          <Button
            variant="destructive"
            disabled={!trimmed || cancelSession.isPending}
            onClick={handleConfirm}
          >
            {t("cancelConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
