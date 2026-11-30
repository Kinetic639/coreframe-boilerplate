import { defineRouting } from "next-intl/routing";
import { baseRoutingConfig } from "@repo/i18n/config";
import { authPathnames } from "@repo/i18n/auth-pathnames";

export const routing = defineRouting({
  ...baseRoutingConfig,
  pathnames: {
    //public
    "/": "/",
    "/features": {
      en: "/features",
      pl: "/funkcjonalonosci",
    },
    "/pricing": {
      en: "/pricing",
      pl: "/cennik",
    },
    "/tools/svwms-wdd-matcher": {
      en: "/tools/svwms-wdd-matcher",
      pl: "/narzedzia/svwms-wdd-matcher",
    },
    "/attachments/[attachmentId]/download/[fileName]": {
      en: "/attachments/[attachmentId]/download/[fileName]",
      pl: "/zalaczniki/[attachmentId]/pobierz/[fileName]",
    },

    // === Admin Panel ===
    "/admin": {
      en: "/admin",
      pl: "/admin",
    },
    "/admin/testing": {
      en: "/admin/testing",
      pl: "/admin/testowanie",
    },
    "/admin/testing/api": {
      en: "/admin/testing/api",
      pl: "/admin/testowanie/api",
    },
    "/admin/testing/database": {
      en: "/admin/testing/database",
      pl: "/admin/testowanie/baza-danych",
    },
    "/admin/testing/permissions": {
      en: "/admin/testing/permissions",
      pl: "/admin/testowanie/uprawnienia",
    },
    "/admin/app-management": {
      en: "/admin/app-management",
      pl: "/admin/zarzadzanie-aplikacja",
    },
    "/admin/app-management/users": {
      en: "/admin/app-management/users",
      pl: "/admin/zarzadzanie-aplikacja/uzytkownicy",
    },
    "/admin/app-management/organizations": {
      en: "/admin/app-management/organizations",
      pl: "/admin/zarzadzanie-aplikacja/organizacje",
    },
    "/admin/app-management/config": {
      en: "/admin/app-management/config",
      pl: "/admin/zarzadzanie-aplikacja/konfiguracja",
    },
    "/admin/feedback": {
      en: "/admin/feedback",
      pl: "/admin/zgloszenia",
    },
    "/admin/logs": {
      en: "/admin/logs",
      pl: "/admin/logi",
    },
    "/admin/analytics": {
      en: "/admin/analytics",
      pl: "/admin/analityka",
    },
    "/admin/plans": {
      en: "/admin/plans",
      pl: "/admin/plany",
    },
    "/admin/pricing": {
      en: "/admin/pricing",
      pl: "/admin/cennik",
    },

    // === Dashboard V2 (New Architecture) ===
    "/dashboard/start": {
      en: "/dashboard/start",
      pl: "/dashboard/start",
    },
    "/dashboard/diagnostics": {
      en: "/dashboard/diagnostics",
      pl: "/dashboard/diagnostyka",
    },
    "/dashboard/home": {
      en: "/dashboard/home",
      pl: "/dashboard/dom",
    },
    "/dashboard/warehouse": {
      en: "/dashboard/warehouse",
      pl: "/dashboard/magazyn",
    },
    "/dashboard/warehouse/inventory": {
      en: "/dashboard/warehouse/inventory",
      pl: "/dashboard/magazyn/inwentarz",
    },
    "/dashboard/warehouse/inventory/movements": {
      en: "/dashboard/warehouse/inventory/movements",
      pl: "/dashboard/magazyn/inwentarz/ruchy",
    },
    "/dashboard/warehouse/inventory/warehouse-stock": {
      en: "/dashboard/warehouse/inventory/warehouse-stock",
      pl: "/dashboard/magazyn/inwentarz/stany-magazynow",
    },
    "/dashboard/warehouse/inventory/movements/[movementId]": {
      en: "/dashboard/warehouse/inventory/movements/[movementId]",
      pl: "/dashboard/magazyn/inwentarz/ruchy/[movementId]",
    },
    "/dashboard/warehouse/inventory/movements/new": {
      en: "/dashboard/warehouse/inventory/movements/new",
      pl: "/dashboard/magazyn/inwentarz/ruchy/nowy",
    },
    "/dashboard/warehouse/inventory/adjustments": {
      en: "/dashboard/warehouse/inventory/adjustments",
      pl: "/dashboard/magazyn/inwentarz/korekty",
    },
    "/dashboard/warehouse/items": {
      en: "/dashboard/warehouse/items",
      pl: "/dashboard/magazyn/produkty",
    },
    "/dashboard/warehouse/items/new": {
      en: "/dashboard/warehouse/items/new",
      pl: "/dashboard/magazyn/produkty/nowy",
    },
    "/dashboard/warehouse/items/import": {
      en: "/dashboard/warehouse/items/import",
      pl: "/dashboard/magazyn/produkty/import",
    },
    "/dashboard/warehouse/items/custom-fields": {
      en: "/dashboard/warehouse/items/custom-fields",
      pl: "/dashboard/magazyn/produkty/pola-wlasne",
    },
    "/dashboard/warehouse/items/[productId]": {
      en: "/dashboard/warehouse/items/[productId]",
      pl: "/dashboard/magazyn/produkty/[productId]",
    },
    "/dashboard/warehouse/items/[productId]/edit": {
      en: "/dashboard/warehouse/items/[productId]/edit",
      pl: "/dashboard/magazyn/produkty/[productId]/edytuj",
    },
    "/dashboard/warehouse/locations": {
      en: "/dashboard/warehouse/locations",
      pl: "/dashboard/magazyn/lokalizacje",
    },
    "/dashboard/warehouse/locations/new": {
      en: "/dashboard/warehouse/locations/new",
      pl: "/dashboard/magazyn/lokalizacje/nowa",
    },
    "/dashboard/warehouse/locations/[locationId]/edit": {
      en: "/dashboard/warehouse/locations/[locationId]/edit",
      pl: "/dashboard/magazyn/lokalizacje/[locationId]/edytuj",
    },
    "/dashboard/warehouse/containers/[id]": {
      en: "/dashboard/warehouse/containers/[id]",
      pl: "/dashboard/magazyn/kontenery/[id]",
    },
    "/dashboard/warehouse/putaway": {
      en: "/dashboard/warehouse/putaway",
      pl: "/dashboard/magazyn/rozlokowanie",
    },
    "/dashboard/warehouse/putaway/changes": {
      en: "/dashboard/warehouse/putaway/changes",
      pl: "/dashboard/magazyn/rozlokowanie/zmiany",
    },
    "/dashboard/warehouse/reservations": {
      en: "/dashboard/warehouse/reservations",
      pl: "/dashboard/magazyn/rezerwacje",
    },
    "/dashboard/warehouse/blocks": {
      en: "/dashboard/warehouse/blocks",
      pl: "/dashboard/magazyn/blokady",
    },
    "/dashboard/warehouse/map": {
      en: "/dashboard/warehouse/map",
      pl: "/dashboard/magazyn/mapa",
    },
    "/dashboard/warehouse/map/[layoutId]": {
      en: "/dashboard/warehouse/map/[layoutId]",
      pl: "/dashboard/magazyn/mapa/[layoutId]",
    },
    "/dashboard/warehouse/alerts": {
      en: "/dashboard/warehouse/alerts",
      pl: "/dashboard/magazyn/alerty",
    },
    "/dashboard/warehouse/audits": {
      en: "/dashboard/warehouse/audits",
      pl: "/dashboard/magazyn/audyty",
    },
    "/dashboard/warehouse/audits/new": {
      en: "/dashboard/warehouse/audits/new",
      pl: "/dashboard/magazyn/audyty/nowy",
    },
    "/dashboard/warehouse/audits/[id]/count": {
      en: "/dashboard/warehouse/audits/[id]/count",
      pl: "/dashboard/magazyn/audyty/[id]/liczenie",
    },
    "/dashboard/warehouse/audits/[id]/review": {
      en: "/dashboard/warehouse/audits/[id]/review",
      pl: "/dashboard/magazyn/audyty/[id]/weryfikacja",
    },
    "/dashboard/warehouse/audits/[id]/report": {
      en: "/dashboard/warehouse/audits/[id]/report",
      pl: "/dashboard/magazyn/audyty/[id]/raport",
    },
    "/dashboard/warehouse/reports/reorder": {
      en: "/dashboard/warehouse/reports/reorder",
      pl: "/dashboard/magazyn/raporty/uzupelnienia",
    },
    "/dashboard/warehouse/sales": {
      en: "/dashboard/warehouse/sales",
      pl: "/dashboard/magazyn/sprzedaz",
    },
    "/dashboard/warehouse/internal-orders": {
      en: "/dashboard/warehouse/internal-orders",
      pl: "/dashboard/magazyn/zamowienia-wewnetrzne",
    },
    "/dashboard/warehouse/internal-orders/[id]": {
      en: "/dashboard/warehouse/internal-orders/[id]",
      pl: "/dashboard/magazyn/zamowienia-wewnetrzne/[id]",
    },
    "/dashboard/warehouse/sales-orders": {
      en: "/dashboard/warehouse/sales-orders",
      pl: "/dashboard/magazyn/zamowienia-sprzedazy",
    },
    "/dashboard/warehouse/clients": {
      en: "/dashboard/warehouse/clients",
      pl: "/dashboard/magazyn/klienci",
    },
    "/dashboard/warehouse/purchases": {
      en: "/dashboard/warehouse/purchases",
      pl: "/dashboard/magazyn/zakupy",
    },
    "/dashboard/warehouse/purchase-orders": {
      en: "/dashboard/warehouse/purchase-orders",
      pl: "/dashboard/magazyn/zamowienia-zakupu",
    },
    "/dashboard/warehouse/deliveries": {
      en: "/dashboard/warehouse/deliveries",
      pl: "/dashboard/magazyn/dostawy",
    },
    "/dashboard/warehouse/suppliers": {
      en: "/dashboard/warehouse/suppliers",
      pl: "/dashboard/magazyn/dostawcy",
    },
    "/dashboard/warehouse/scanning/delivery": {
      en: "/dashboard/warehouse/scanning/delivery",
      pl: "/dashboard/magazyn/skanowanie/dostawy",
    },
    "/dashboard/warehouse/labels": {
      en: "/dashboard/warehouse/labels",
      pl: "/dashboard/magazyn/etykiety",
    },
    "/dashboard/warehouse/settings": {
      en: "/dashboard/warehouse/settings",
      pl: "/dashboard/magazyn/ustawienia",
    },
    "/dashboard/teams": {
      en: "/dashboard/teams",
      pl: "/dashboard/zespoly",
    },
    "/dashboard/organization-management": {
      en: "/dashboard/organization-management",
      pl: "/dashboard/zarzadzanie-organizacja",
    },
    "/dashboard/organization/profile": {
      en: "/dashboard/organization/profile",
      pl: "/dashboard/organizacja/profil",
    },
    "/dashboard/organization/public-profile": {
      en: "/dashboard/organization/public-profile",
      pl: "/dashboard/organizacja/profil-publiczny",
    },
    "/dashboard/organization/public-profile/[tab]": {
      en: "/dashboard/organization/public-profile/[tab]",
      pl: "/dashboard/organizacja/profil-publiczny/[tab]",
    },
    "/dashboard/organization/public-profile/members/[memberId]": {
      en: "/dashboard/organization/public-profile/members/[memberId]",
      pl: "/dashboard/organizacja/profil-publiczny/czlonkowie/[memberId]",
    },
    "/dashboard/organization/users": {
      en: "/dashboard/organization/users",
      pl: "/dashboard/organizacja/uzytkownicy",
    },
    "/dashboard/organization/users/members": {
      en: "/dashboard/organization/users/members",
      pl: "/dashboard/organizacja/uzytkownicy/czlonkowie",
    },
    "/dashboard/organization/users/members/[memberId]": {
      en: "/dashboard/organization/users/members/[memberId]",
      pl: "/dashboard/organizacja/uzytkownicy/czlonkowie/[memberId]",
    },
    "/dashboard/organization/users/invitations": {
      en: "/dashboard/organization/users/invitations",
      pl: "/dashboard/organizacja/uzytkownicy/zaproszenia",
    },
    "/dashboard/organization/users/roles": {
      en: "/dashboard/organization/users/roles",
      pl: "/dashboard/organizacja/uzytkownicy/role",
    },
    "/dashboard/organization/users/positions": {
      en: "/dashboard/organization/users/positions",
      pl: "/dashboard/organizacja/uzytkownicy/stanowiska",
    },
    "/dashboard/organization/users/branches": {
      en: "/dashboard/organization/users/branches",
      pl: "/dashboard/organizacja/uzytkownicy/oddzialy",
    },
    "/dashboard/organization/branches": {
      en: "/dashboard/organization/branches",
      pl: "/dashboard/organizacja/oddzialy",
    },
    "/dashboard/organization/qr-codes": {
      en: "/dashboard/organization/qr-codes",
      pl: "/dashboard/organizacja/kody-qr",
    },
    "/dashboard/organization/billing": {
      en: "/dashboard/organization/billing",
      pl: "/dashboard/organizacja/rozliczenia",
    },
    "/dashboard/organization/activity": {
      en: "/dashboard/organization/activity",
      pl: "/dashboard/organizacja/aktywnosc",
    },
    "/dashboard/organization/audit": {
      en: "/dashboard/organization/audit",
      pl: "/dashboard/organizacja/audyt",
    },
    "/dashboard/activity": {
      en: "/dashboard/activity",
      pl: "/dashboard/aktywnosc",
    },

    // === Workshop module ===
    "/dashboard/workshop": {
      en: "/dashboard/workshop",
      pl: "/dashboard/warsztat",
    },
    "/dashboard/workshop/new": {
      en: "/dashboard/workshop/new",
      pl: "/dashboard/warsztat/nowe",
    },
    "/dashboard/workshop/import": {
      en: "/dashboard/workshop/import",
      pl: "/dashboard/warsztat/import",
    },
    "/dashboard/workshop/[id]": {
      en: "/dashboard/workshop/[id]",
      pl: "/dashboard/warsztat/[id]",
    },

    // === Help Desk module ===
    "/dashboard/help-desk": {
      en: "/dashboard/help-desk",
      pl: "/dashboard/help-desk",
    },
    "/dashboard/help-desk/tickets": {
      en: "/dashboard/help-desk/tickets",
      pl: "/dashboard/help-desk/zgloszenia",
    },
    "/dashboard/help-desk/tickets/new": {
      en: "/dashboard/help-desk/tickets/new",
      pl: "/dashboard/help-desk/zgloszenia/nowe",
    },
    "/dashboard/help-desk/tickets/[ticketId]": {
      en: "/dashboard/help-desk/tickets/[ticketId]",
      pl: "/dashboard/help-desk/zgloszenia/[ticketId]",
    },
    "/dashboard/help-desk/settings": {
      en: "/dashboard/help-desk/settings",
      pl: "/dashboard/help-desk/ustawienia",
    },
    "/dashboard/help-desk/ticket-types/[typeId]": {
      en: "/dashboard/help-desk/ticket-types/[typeId]",
      pl: "/dashboard/help-desk/typy-zgloszen/[typeId]",
    },
    "/dashboard/help-desk/ticket-types": {
      en: "/dashboard/help-desk/ticket-types",
      pl: "/dashboard/help-desk/typy-zgloszen",
    },

    // === Planning module ===
    "/dashboard/planning": {
      en: "/dashboard/planning",
      pl: "/dashboard/planowanie",
    },
    "/dashboard/messages": {
      en: "/dashboard/messages",
      pl: "/dashboard/wiadomosci",
    },
    "/dashboard/notifications": {
      en: "/dashboard/notifications",
      pl: "/dashboard/powiadomienia",
    },
    "/dashboard/planning/tasks": {
      en: "/dashboard/planning/tasks",
      pl: "/dashboard/planowanie/zadania",
    },
    "/dashboard/planning/tasks/[taskId]": {
      en: "/dashboard/planning/tasks/[taskId]",
      pl: "/dashboard/planowanie/zadania/[taskId]",
    },
    "/dashboard/planning/boards": {
      en: "/dashboard/planning/boards",
      pl: "/dashboard/planowanie/tablice",
    },
    "/dashboard/planning/settings": {
      en: "/dashboard/planning/settings",
      pl: "/dashboard/planowanie/ustawienia",
    },

    // === Analytics & Reports module ===
    "/dashboard/analytics": {
      en: "/dashboard/analytics",
      pl: "/dashboard/analityka",
    },
    "/dashboard/analytics/activity": {
      en: "/dashboard/analytics/activity",
      pl: "/dashboard/analityka/aktywnosc",
    },
    "/dashboard/analytics/audit": {
      en: "/dashboard/analytics/audit",
      pl: "/dashboard/analityka/audyt",
    },
    "/dashboard/qr": {
      en: "/dashboard/qr",
      pl: "/dashboard/kody-qr",
    },
    "/dashboard/qr/assign/[token]": {
      en: "/dashboard/qr/assign/[token]",
      pl: "/dashboard/kody-qr/przypisz/[token]",
    },
    "/dashboard/support": {
      en: "/dashboard/support",
      pl: "/dashboard/wsparcie",
    },
    "/dashboard/access-denied": {
      en: "/dashboard/access-denied",
      pl: "/dashboard/brak-dostepu",
    },

    // === Tools module ===
    "/dashboard/tools": {
      en: "/dashboard/tools",
      pl: "/dashboard/narzedzia",
    },
    "/dashboard/tools/[slug]": {
      en: "/dashboard/tools/[slug]",
      pl: "/dashboard/narzedzia/[slug]",
    },

    // === Invitation system ===
    "/invite/[token]": {
      en: "/invite/[token]",
      pl: "/zaproszenie/[token]",
    },
    "/invite/resolve": {
      en: "/invite/resolve",
      pl: "/zaproszenie/resolve",
    },

    // === Onboarding entry ===
    "/onboarding": {
      en: "/onboarding",
      pl: "/onboarding",
    },

    // === App chooser (after sign-in: ERP, Zapytania, VMI) ===
    "/apps": {
      en: "/apps",
      pl: "/aplikacje",
    },

    // === QR redirect system ===
    "/qr/[token]": {
      en: "/qr/[token]",
      pl: "/qr/[token]",
    },

    // === User Account module (V2) ===
    "/dashboard/account": {
      en: "/dashboard/account",
      pl: "/dashboard/konto",
    },
    "/dashboard/account/profile": {
      en: "/dashboard/account/profile",
      pl: "/dashboard/konto/profil",
    },
    "/dashboard/account/preferences": {
      en: "/dashboard/account/preferences",
      pl: "/dashboard/konto/ustawienia",
    },
    "/dashboard/account/notifications": {
      en: "/dashboard/account/notifications",
      pl: "/dashboard/konto/powiadomienia",
    },
    "/dashboard/account/feedback": {
      en: "/dashboard/account/feedback",
      pl: "/dashboard/konto/zgloszenia",
    },

    // === Auth ===
    ...authPathnames,
  },
});

export type Pathnames = keyof typeof routing.pathnames;
export type Locale = (typeof routing.locales)[number];

export default routing;
