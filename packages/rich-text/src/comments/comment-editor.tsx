"use client";

import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@repo/ui/button";
import { RichTextEditorField } from "../rich-text-editor-field";
import { isRichTextEmpty } from "../rich-text-utils";
import { cn } from "@repo/ui/utils";
import type { CommentEditorProps } from "./comment-types";

export function CommentEditor({
  value,
  onChange,
  onSubmit,
  placeholder,
  submitLabel,
  submittingLabel,
  cancelLabel,
  onCancel,
  disabled = false,
  submitting = false,
  maxLength = 2000,
  upload = null,
  density = "default",
  autoDisableSubmitWhenEmpty = true,
  className,
  editorClassName,
  actions,
  id,
  mention,
  autoFocus = false,
}: CommentEditorProps) {
  const t = useTranslations("components.comments");
  const empty = isRichTextEmpty(value);
  const submitDisabled = disabled || submitting || (autoDisableSubmitWhenEmpty && empty);
  const compact = density === "compact";
  const resolvedPlaceholder = placeholder ?? t("placeholder");
  const resolvedSubmitLabel = submitLabel ?? t("submit");
  const resolvedSubmittingLabel = submittingLabel ?? t("submitting");
  const resolvedCancelLabel = cancelLabel ?? t("cancel");

  return (
    <div className={cn("min-w-0", className)}>
      <RichTextEditorField
        id={id}
        value={value}
        onChange={onChange}
        variant="comment"
        upload={upload}
        onSubmitShortcut={() => {
          if (onSubmit && !submitDisabled) onSubmit(value);
        }}
        placeholder={resolvedPlaceholder}
        disabled={disabled || submitting}
        maxLength={maxLength}
        mention={mention}
        autoFocus={autoFocus}
        className={editorClassName}
        contentClassName={cn(
          compact ? "[&_.ProseMirror]:min-h-[52px]" : "[&_.ProseMirror]:min-h-[72px]"
        )}
      />

      {(onSubmit || onCancel || actions) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {onSubmit && (
              <Button
                type="button"
                size={compact ? "sm" : "default"}
                onClick={() => onSubmit(value)}
                disabled={submitDisabled}
              >
                <Send className="h-4 w-4" />
                {submitting ? resolvedSubmittingLabel : resolvedSubmitLabel}
              </Button>
            )}

            {onCancel && (
              <Button
                type="button"
                variant="outline"
                size={compact ? "sm" : "default"}
                onClick={onCancel}
                disabled={disabled || submitting}
              >
                {resolvedCancelLabel}
              </Button>
            )}
          </div>

          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
    </div>
  );
}
