"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ArrowLeftRight,
  CheckSquare,
  ClipboardCheck,
  KanbanSquare,
  PackagePlus,
  Plus,
  Ticket,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TaskCreateLauncher } from "@/components/planning/task-create-launcher";

type QuickAddDialog = "task" | "kanban-card" | null;

interface QuickAddAction {
  id: string;
  label: string;
  description: string;
  icon: typeof Plus;
  onSelect: () => void;
}

export function HeaderQuickAdd() {
  const t = useTranslations("dashboard.header.quickAdd");
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<QuickAddDialog>(null);

  const closeDialog = useCallback(() => setDialog(null), []);

  const openDialog = useCallback((nextDialog: QuickAddDialog) => {
    setMenuOpen(false);
    setDialog(nextDialog);
  }, []);

  const navigate = useCallback(
    (href: string) => {
      setMenuOpen(false);
      router.push(href);
    },
    [router]
  );

  const groups = useMemo(
    () => [
      {
        id: "warehouse",
        title: t("warehouse.title"),
        actions: [
          {
            id: "item",
            label: t("warehouse.item"),
            description: t("warehouse.itemDescription"),
            icon: PackagePlus,
            onSelect: () => navigate("/dashboard/warehouse/items/new"),
          },
          {
            id: "movement",
            label: t("warehouse.movement"),
            description: t("warehouse.movementDescription"),
            icon: ArrowLeftRight,
            onSelect: () => navigate("/dashboard/warehouse/inventory/movements/new"),
          },
          {
            id: "audit",
            label: t("warehouse.audit"),
            description: t("warehouse.auditDescription"),
            icon: ClipboardCheck,
            onSelect: () => navigate("/dashboard/warehouse/audits/new"),
          },
        ],
      },
      {
        id: "helpdesk",
        title: t("helpdesk.title"),
        actions: [
          {
            id: "ticket",
            label: t("helpdesk.ticket"),
            description: t("helpdesk.ticketDescription"),
            icon: Ticket,
            onSelect: () => navigate("/dashboard/help-desk/tickets/new"),
          },
        ],
      },
      {
        id: "planning",
        title: t("planning.title"),
        actions: [
          {
            id: "task",
            label: t("planning.task"),
            description: t("planning.taskDescription"),
            icon: CheckSquare,
            onSelect: () => openDialog("task"),
          },
          {
            id: "kanbanCard",
            label: t("planning.kanbanCard"),
            description: t("planning.kanbanCardDescription"),
            icon: KanbanSquare,
            onSelect: () => openDialog("kanban-card"),
          },
        ],
      },
    ],
    [navigate, openDialog, t]
  );

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button size="sm" className="h-8 w-8 p-0" aria-label={t("tooltip")} title={t("tooltip")}>
            <Plus className="h-5 w-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          className="w-[min(calc(100vw-2rem),42rem)] rounded-lg border bg-popover p-0 shadow-xl"
        >
          <div className="grid gap-5 p-5 md:grid-cols-3">
            {groups.map((group) => (
              <section key={group.id} className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.title}
                </p>
                <div className="space-y-1">
                  {group.actions.map((action) => (
                    <QuickAddActionButton key={action.id} action={action} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* The same full form as the task list; a board card is a task started on a board. */}
      <TaskCreateLauncher
        request={dialog === null ? null : { placement: dialog === "task" ? "list" : "board" }}
        onClose={closeDialog}
        onCreated={(task) =>
          router.push(
            task.board_id
              ? `/dashboard/planning/boards?board=${task.board_id}`
              : `/dashboard/planning/tasks?selected=${task.task_number}`
          )
        }
      />
    </>
  );
}

function QuickAddActionButton({ action }: { action: QuickAddAction }) {
  const Icon = action.icon;

  return (
    <button
      type="button"
      onClick={action.onSelect}
      className="group flex w-full items-start gap-3 rounded-md border border-transparent px-2 py-2 text-left transition hover:border-primary/30 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition group-hover:bg-primary group-hover:text-primary-foreground">
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium leading-none">{action.label}</span>
        <span className="mt-1 block text-xs leading-snug text-muted-foreground">
          {action.description}
        </span>
      </span>
    </button>
  );
}
