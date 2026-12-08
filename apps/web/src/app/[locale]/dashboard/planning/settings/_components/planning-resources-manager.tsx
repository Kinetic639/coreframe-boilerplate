"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  deleteResourceAction,
  saveResourceAction,
  setResourceActiveAction,
} from "@/app/actions/planning/resources";
import {
  RESOURCE_KINDS,
  type PlanningResource,
  type ResourceKind,
} from "@/lib/types/planning-resources";

interface PlanningResourcesManagerProps {
  initialResources: PlanningResource[];
}

function byName(a: PlanningResource, b: PlanningResource) {
  return a.name.localeCompare(b.name);
}

/** Ramps, forklifts, rooms and vehicles that calendar events can book. */
export function PlanningResourcesManager({ initialResources }: PlanningResourcesManagerProps) {
  const t = useTranslations("modules.planning.calendar.resources");
  const [resources, setResources] = useState(() => [...initialResources].sort(byName));
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ResourceKind>("dock");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; kind: ResourceKind } | null>(
    null
  );
  const [toDelete, setToDelete] = useState<PlanningResource | null>(null);

  const replace = (resource: PlanningResource) =>
    setResources((current) =>
      [...current.filter((item) => item.id !== resource.id), resource].sort(byName)
    );

  const failureText = (error: string) =>
    error === "A resource with this name already exists" ? t("duplicate") : t("failed");

  const add = async () => {
    if (!name.trim()) return;
    setSaving(true);
    const result = await saveResourceAction({ name, kind });
    setSaving(false);
    if ("error" in result) {
      toast.error(failureText(result.error));
      return;
    }
    replace(result.data);
    setName("");
    toast.success(t("added", { name: result.data.name }));
  };

  const saveEdit = async () => {
    if (!editing || !editing.name.trim()) return;
    const current = resources.find((item) => item.id === editing.id);
    const result = await saveResourceAction({
      id: editing.id,
      name: editing.name,
      kind: editing.kind,
      color: current?.color ?? null,
      description: current?.description ?? null,
    });
    if ("error" in result) {
      toast.error(failureText(result.error));
      return;
    }
    replace(result.data);
    setEditing(null);
  };

  const toggleActive = async (resource: PlanningResource, isActive: boolean) => {
    replace({ ...resource, isActive });
    const result = await setResourceActiveAction({ id: resource.id, isActive });
    if ("error" in result) {
      replace(resource);
      toast.error(t("failed"));
    }
  };

  const remove = async (resource: PlanningResource) => {
    const result = await deleteResourceAction({ id: resource.id });
    if ("error" in result) {
      toast.error(t("failed"));
      return;
    }
    setResources((current) => current.filter((item) => item.id !== resource.id));
    toast.success(t("deleted", { name: resource.name }));
  };

  const kindSelect = (value: ResourceKind, onChange: (kind: ResourceKind) => void, id: string) => (
    <Select value={value} onValueChange={(next) => onChange(next as ResourceKind)}>
      <SelectTrigger id={id} className="h-9 w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {RESOURCE_KINDS.map((option) => (
          <SelectItem key={option} value={option}>
            {t(`kinds.${option}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="planning-resource-name">{t("name")}</Label>
          <Input
            id="planning-resource-name"
            value={name}
            maxLength={120}
            placeholder={t("namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
            className="h-9 w-56"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="planning-resource-kind">{t("kind")}</Label>
          {kindSelect(kind, setKind, "planning-resource-kind")}
        </div>
        <Button type="submit" size="sm" className="h-9" disabled={saving || !name.trim()}>
          <Plus className="mr-1.5 h-4 w-4" />
          {t("add")}
        </Button>
      </form>

      {resources.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed px-4 py-6 text-center text-sm">
          {t("empty")}
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {resources.map((resource) => (
            <li key={resource.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              {editing?.id === resource.id ? (
                <form
                  className="flex flex-1 flex-wrap items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveEdit();
                  }}
                >
                  <Input
                    aria-label={t("name")}
                    value={editing.name}
                    maxLength={120}
                    autoFocus
                    onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                    onKeyDown={(event) => event.key === "Escape" && setEditing(null)}
                    className="h-8 w-56"
                  />
                  {kindSelect(
                    editing.kind,
                    (next) => setEditing({ ...editing, kind: next }),
                    `planning-resource-kind-${resource.id}`
                  )}
                  <Button
                    type="submit"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title={t("save")}
                    aria-label={t("save")}
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title={t("cancel")}
                    aria-label={t("cancel")}
                    onClick={() => setEditing(null)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </form>
              ) : (
                <>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-medium ${resource.isActive ? "" : "text-muted-foreground line-through"}`}
                    >
                      {resource.name}
                    </p>
                    <p className="text-muted-foreground text-xs">{t(`kinds.${resource.kind}`)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      id={`planning-resource-active-${resource.id}`}
                      checked={resource.isActive}
                      onCheckedChange={(checked) => void toggleActive(resource, checked)}
                    />
                    <Label
                      htmlFor={`planning-resource-active-${resource.id}`}
                      className="text-muted-foreground text-xs"
                    >
                      {t("active")}
                    </Label>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title={t("edit")}
                    aria-label={t("edit")}
                    onClick={() =>
                      setEditing({ id: resource.id, name: resource.name, kind: resource.kind })
                    }
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="text-destructive h-8 w-8"
                    title={t("delete")}
                    aria-label={t("delete")}
                    onClick={() => setToDelete(resource)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={Boolean(toDelete)} onOpenChange={(open) => !open && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteTitle", { name: toDelete?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => toDelete && void remove(toDelete)}
            >
              {t("deleteConfirm", { name: toDelete?.name ?? "" })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
