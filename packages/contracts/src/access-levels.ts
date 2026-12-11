/**
 * Access levels: the vocabulary people use to give access, instead of
 * ticking single permissions.
 *
 * Each module has ordered levels. A level holds the permissions it ADDS to the
 * level below it; a role with level N holds the permissions of levels 1..N.
 *
 * The database keeps the same data in `module_access_levels` (migration
 * 20270112090000_roles_stage2_access_levels). A test checks both stay equal.
 */

export type AccessModuleKey =
  | "warehouse"
  | "wdd_matcher"
  | "planning"
  | "crm"
  | "helpdesk"
  | "workshop"
  | "admin";

export interface AccessLevelDef {
  key: string;
  /** 1 = lowest level. */
  rank: number;
  namePl: string;
  nameEn: string;
  /** Permissions this level adds to the level below it. */
  adds: readonly string[];
}

export interface AccessModuleDef {
  key: AccessModuleKey;
  namePl: string;
  nameEn: string;
  /** A level in this module opens the ERP app (and the ERP bundle). */
  erp: boolean;
  levels: readonly AccessLevelDef[];
}

/** Every member of an organization holds these, with or without ERP. */
export const BASE_BUNDLE = ["account.*", "self.*", "org.read", "module.home.access"] as const;

/** Any ERP module level adds these. */
export const ERP_BUNDLE = [
  "app.erp.access",
  "branches.read",
  "members.read",
  "messages.use",
  "module.tools.access",
  "tools.read",
  "tools.manage",
] as const;

export const ACCESS_MODULES: readonly AccessModuleDef[] = [
  {
    key: "warehouse",
    namePl: "Magazyn",
    nameEn: "Warehouse",
    erp: true,
    levels: [
      {
        key: "view",
        rank: 1,
        namePl: "Podgląd",
        nameEn: "View",
        adds: [
          "module.warehouse.access",
          "warehouse.read",
          "warehouse.products.read",
          "warehouse.inventory.read",
          "warehouse.locations.read",
          "warehouse.layouts.read",
          "warehouse.reports.read",
          "warehouse.audits.read",
          "warehouse.procurement.read",
          "qr.read",
        ],
      },
      {
        key: "work",
        rank: 2,
        namePl: "Pracownik",
        nameEn: "Employee",
        adds: ["warehouse.inventory.operate", "qr.assign", "crm.parties.quick_create"],
      },
      {
        key: "manage",
        rank: 3,
        namePl: "Kierownik",
        nameEn: "Manager",
        adds: [
          "warehouse.products.manage",
          "warehouse.products.archive",
          "warehouse.locations.manage",
          "warehouse.layouts.manage",
          "warehouse.layouts.publish",
          "warehouse.inventory.adjust",
          "warehouse.inventory.reverse",
          "warehouse.audits.manage",
          "warehouse.procurement.manage",
          "warehouse.imports.manage",
          "warehouse.pricing.read",
          "warehouse.pricing.manage",
          "warehouse.settings.manage",
          "warehouse.structure.manage",
          "qr.create",
          "qr.export",
          "qr.revoke",
        ],
      },
    ],
  },
  {
    key: "wdd_matcher",
    namePl: "Dopasowanie WZ",
    nameEn: "Delivery note matching",
    erp: true,
    levels: [
      { key: "view", rank: 1, namePl: "Podgląd", nameEn: "View", adds: ["wdd_matcher.read"] },
      {
        key: "work",
        rank: 2,
        namePl: "Pracownik",
        nameEn: "Employee",
        adds: ["wdd_matcher.upload", "wdd_matcher.review"],
      },
      {
        key: "manage",
        rank: 3,
        namePl: "Kierownik",
        nameEn: "Manager",
        adds: ["wdd_matcher.approve"],
      },
    ],
  },
  {
    key: "planning",
    namePl: "Planowanie",
    nameEn: "Planning",
    erp: true,
    levels: [
      {
        key: "view",
        rank: 1,
        namePl: "Podgląd",
        nameEn: "View",
        adds: [
          "module.planning.access",
          "planning.read",
          "planning.boards.read",
          "planning.tasks.read",
          "planning.notes.read",
          "planning.team.read",
        ],
      },
      {
        key: "work",
        rank: 2,
        namePl: "Pracownik",
        nameEn: "Employee",
        adds: [
          "planning.boards.create",
          "planning.boards.update",
          "planning.tasks.create",
          "planning.tasks.update",
          "planning.tasks.assign",
          "planning.notes.create",
        ],
      },
      {
        key: "manage",
        rank: 3,
        namePl: "Kierownik",
        nameEn: "Manager",
        adds: [
          "planning.boards.delete",
          "planning.tasks.delete",
          "planning.notes.manage",
          "planning.notes.publish",
          "planning.notes.important",
          "planning.absences.manage",
          "planning.resources.manage",
          "planning.settings.manage",
        ],
      },
    ],
  },
  {
    key: "crm",
    namePl: "CRM",
    nameEn: "CRM",
    erp: true,
    levels: [
      {
        key: "view",
        rank: 1,
        namePl: "Podgląd",
        nameEn: "View",
        adds: ["module.crm.access", "crm.read", "crm.parties.read", "crm.contacts.read"],
      },
      {
        key: "work",
        rank: 2,
        namePl: "Pracownik",
        nameEn: "Employee",
        adds: [
          "crm.parties.create",
          "crm.parties.update",
          "crm.parties.quick_create",
          "crm.contacts.create",
          "crm.contacts.update",
        ],
      },
      {
        key: "manage",
        rank: 3,
        namePl: "Kierownik",
        nameEn: "Manager",
        adds: ["crm.parties.delete", "crm.contacts.delete", "crm.settings.manage"],
      },
    ],
  },
  {
    key: "helpdesk",
    namePl: "Zgłoszenia",
    nameEn: "Requests",
    // Requests is its own app: sending requests does not open the ERP.
    erp: false,
    levels: [
      {
        key: "send",
        rank: 1,
        namePl: "Wysyłanie",
        nameEn: "Send",
        adds: [
          "module.helpdesk.access",
          "helpdesk.read",
          "helpdesk.tickets.read",
          "helpdesk.tickets.create",
        ],
      },
      {
        key: "handle",
        rank: 2,
        namePl: "Obsługa",
        nameEn: "Handle",
        adds: ["helpdesk.tickets.manage"],
      },
      {
        key: "manage",
        rank: 3,
        namePl: "Kierownik",
        nameEn: "Manager",
        adds: ["helpdesk.manage", "helpdesk.settings.manage", "helpdesk.ticket-types.manage"],
      },
    ],
  },
  {
    key: "workshop",
    namePl: "Warsztat",
    nameEn: "Workshop",
    erp: true,
    levels: [
      {
        key: "view",
        rank: 1,
        namePl: "Podgląd",
        nameEn: "View",
        adds: ["module.workshop.access", "workshop.read", "workshop.repair_orders.read"],
      },
      {
        key: "work",
        rank: 2,
        namePl: "Pracownik",
        nameEn: "Employee",
        adds: ["workshop.repair_orders.manage_own"],
      },
      {
        key: "manage",
        rank: 3,
        namePl: "Kierownik",
        nameEn: "Manager",
        adds: ["workshop.repair_orders.manage_all", "workshop.manage"],
      },
    ],
  },
  {
    key: "admin",
    namePl: "Administracja",
    nameEn: "Administration",
    erp: true,
    levels: [
      {
        key: "people",
        rank: 1,
        namePl: "Zarządzanie ludźmi",
        nameEn: "People",
        adds: [
          "module.organization-management.access",
          "members.read",
          "members.manage",
          "invites.read",
          "invites.create",
          "invites.cancel",
        ],
      },
      {
        key: "full",
        rank: 2,
        namePl: "Pełna",
        nameEn: "Full",
        adds: [
          "org.update",
          "branches.read",
          "branches.create",
          "branches.update",
          "branches.delete",
          "branches.view.any",
          "branches.view.update.any",
          "branches.view.remove.any",
          "module.analytics.access",
          "analytics.read",
          "analytics.activity.read",
          "analytics.reports.read",
          "analytics.audit.read",
          "analytics.exports.manage",
          "audit.events.read",
          "events.org_activity.read",
        ],
      },
    ],
  },
] as const;

/** Single permissions that can be switched on above a level (stored in roles.extra_permissions). */
export const ACCESS_TOGGLES = [
  {
    slug: "warehouse.pricing.read",
    module: "warehouse",
    namePl: "Widzi ceny",
    nameEn: "Sees prices",
  },
  {
    slug: "warehouse.pricing.manage",
    module: "warehouse",
    namePl: "Zmienia ceny",
    nameEn: "Changes prices",
  },
  {
    slug: "warehouse.inventory.reverse",
    module: "warehouse",
    namePl: "Cofa dokumenty",
    nameEn: "Reverses documents",
  },
  {
    slug: "warehouse.inventory.adjust",
    module: "warehouse",
    namePl: "Robi korekty stanów",
    nameEn: "Adjusts stock",
  },
  {
    slug: "branch.roles.manage",
    module: "admin",
    namePl: "Zarządza rolami w tym oddziale",
    nameEn: "Manages roles in this branch",
  },
] as const;

export type AccessMap = Partial<Record<AccessModuleKey, string>>;

export interface RoleTemplateDef {
  key: string;
  namePl: string;
  descriptionPl: string;
  access: AccessMap;
  extra: readonly string[];
}

/** Roles every organization starts with (besides the owner). */
export const ROLE_TEMPLATES: readonly RoleTemplateDef[] = [
  {
    key: "administrator",
    namePl: "Administrator",
    descriptionPl: "Prowadzi system: pełny dostęp do modułów i administracji, bez płatności.",
    access: {
      warehouse: "manage",
      wdd_matcher: "manage",
      planning: "manage",
      crm: "manage",
      helpdesk: "manage",
      workshop: "manage",
      admin: "full",
    },
    extra: [],
  },
  {
    key: "manager",
    namePl: "Kierownik",
    descriptionPl: "Szef zespołu lub oddziału: zarządza pracą i zaprasza ludzi.",
    access: {
      warehouse: "manage",
      wdd_matcher: "manage",
      planning: "manage",
      crm: "work",
      helpdesk: "manage",
      workshop: "manage",
      admin: "people",
    },
    extra: [],
  },
  {
    key: "employee",
    namePl: "Pracownik",
    descriptionPl: "Domyślna rola przy zaproszeniu: codzienna praca w ERP i obsługa zgłoszeń.",
    access: {
      warehouse: "work",
      wdd_matcher: "work",
      planning: "work",
      crm: "view",
      helpdesk: "handle",
      workshop: "work",
    },
    extra: ["warehouse.pricing.read"],
  },
  {
    key: "warehouse_worker",
    namePl: "Magazynier",
    descriptionPl: "Praca w magazynie: przyjęcia, wydania, przesunięcia, liczenie.",
    access: { warehouse: "work", wdd_matcher: "work", planning: "work" },
    extra: [],
  },
  {
    key: "customer_service",
    namePl: "Obsługa klienta",
    descriptionPl: "CRM i zgłoszenia, podgląd magazynu.",
    access: { warehouse: "view", planning: "work", crm: "work", helpdesk: "manage" },
    extra: [],
  },
  {
    key: "viewer",
    namePl: "Tylko podgląd",
    descriptionPl: "Księgowość lub audytor: wszystko do podglądu, bez zmian.",
    access: {
      warehouse: "view",
      wdd_matcher: "view",
      planning: "view",
      crm: "view",
      helpdesk: "send",
      workshop: "view",
    },
    extra: [],
  },
  {
    key: "requester",
    namePl: "Zgłaszający",
    descriptionPl:
      "Tylko aplikacja Zgłoszenia: wysyła zgłoszenia i widzi swoje. Bez dostępu do ERP.",
    access: { helpdesk: "send" },
    extra: [],
  },
] as const;
