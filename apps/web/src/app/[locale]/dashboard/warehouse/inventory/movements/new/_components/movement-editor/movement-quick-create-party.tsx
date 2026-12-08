"use client";

import React, { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Search } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { quickCreateCrmPartyForMovementAction } from "@/app/actions/warehouse/inventory";
import { lookupCrmRegistryAction } from "@/app/actions/crm";
import { taxIdProblem } from "@/lib/crm/tax-id";
import type { OrganizationEntityNumberLookup } from "@/server/services/organization.service";

type Form = {
  taxId: string;
  name: string;
  street: string;
  buildingNumber: string;
  unitNumber: string;
  postalCode: string;
  city: string;
  phone: string;
  countryCode: string;
  regon: string | null;
  krs: string | null;
  vatStatus: "active" | "exempt" | "not_registered" | "invalid" | null;
};

const EMPTY: Form = {
  taxId: "",
  name: "",
  street: "",
  buildingNumber: "",
  unitNumber: "",
  postalCode: "",
  city: "",
  phone: "",
  countryCode: "PL",
  regon: null,
  krs: null,
  vatStatus: null,
};

/**
 * A new counterparty added from a warehouse document: NIP (with data from the
 * VAT white list or VIES), name and address. The same NIP already in the CRM
 * is picked instead of creating a second one.
 */
export function MovementQuickCreateParty({
  initialName,
  initialTaxId,
  onCreated,
  onCancel,
}: {
  initialName?: string;
  initialTaxId?: string;
  onCreated: (lookup: OrganizationEntityNumberLookup) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("warehouseInventory.movementEditor.quickCreate");
  const [form, setForm] = useState<Form>({
    ...EMPTY,
    name: initialName ?? "",
    taxId: initialTaxId ?? "",
  });
  const [taxIdTouched, setTaxIdTouched] = useState(false);
  const [lookupPending, startLookup] = useTransition();
  const [savePending, startSave] = useTransition();

  const set = (key: keyof Form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const taxIdInvalid = taxIdTouched && Boolean(form.taxId.trim()) && !!taxIdProblem(form.taxId);

  const fetchFromRegistry = () => {
    const taxId = form.taxId.trim();
    if (!taxId || taxIdProblem(taxId)) {
      setTaxIdTouched(true);
      return;
    }
    startLookup(async () => {
      const result = await lookupCrmRegistryAction({ tax_id: taxId });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      const company = result.data;
      if (!company.found) {
        toast.info(t("notFound"));
        return;
      }
      setForm((f) => ({
        ...f,
        name: company.name ?? f.name,
        street: company.address?.street ?? f.street,
        buildingNumber: company.address?.building_number ?? f.buildingNumber,
        unitNumber: company.address?.unit_number ?? f.unitNumber,
        postalCode: company.address?.postal_code ?? f.postalCode,
        city: company.address?.city ?? f.city,
        countryCode: company.country_code || f.countryCode,
        regon: company.regon,
        krs: company.krs,
        vatStatus: company.vat_status,
      }));
      if (company.vat_status && company.vat_status !== "active") {
        toast.warning(t("vatNotActive"));
      }
    });
  };

  const save = () => {
    setTaxIdTouched(true);
    if (!form.name.trim() || taxIdInvalid) return;
    startSave(async () => {
      const result = await quickCreateCrmPartyForMovementAction({
        display_name: form.name,
        tax_id: form.taxId || null,
        phone: form.phone || null,
        regon: form.regon,
        krs: form.krs,
        country_code: form.countryCode || undefined,
        vat_status: form.vatStatus,
        role: "supplier",
        address: {
          street: form.street || null,
          building_number: form.buildingNumber || null,
          unit_number: form.unitNumber || null,
          postal_code: form.postalCode || null,
          city: form.city || null,
        },
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success(result.data.created ? t("created") : t("existing"));
      onCreated(result.data.lookup);
    });
  };

  return (
    <form
      className="space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <div className="space-y-1">
        <Label htmlFor="quick-party-nip" className="text-xs">
          {t("taxId")}
        </Label>
        <div className="flex gap-2">
          <Input
            id="quick-party-nip"
            value={form.taxId}
            onChange={(e) => set("taxId", e.target.value)}
            onBlur={() => setTaxIdTouched(true)}
            aria-invalid={taxIdInvalid || undefined}
            className="h-9 font-mono"
            autoFocus
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 shrink-0 gap-1.5"
            onClick={fetchFromRegistry}
            disabled={lookupPending || !form.taxId.trim()}
          >
            {lookupPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            {t("fetch")}
          </Button>
        </div>
        {taxIdInvalid && (
          <p className="text-xs text-destructive" role="alert">
            {t("taxIdInvalid")}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="quick-party-name" className="text-xs">
          {t("name")} <span className="text-destructive">*</span>
        </Label>
        <Input
          id="quick-party-name"
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          className="h-9"
          maxLength={300}
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2 space-y-1">
          <Label htmlFor="quick-party-street" className="text-xs">
            {t("street")}
          </Label>
          <Input
            id="quick-party-street"
            value={form.street}
            onChange={(e) => set("street", e.target.value)}
            className="h-9"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="quick-party-building" className="text-xs">
            {t("buildingNumber")}
          </Label>
          <Input
            id="quick-party-building"
            value={form.buildingNumber}
            onChange={(e) => set("buildingNumber", e.target.value)}
            className="h-9"
          />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1">
          <Label htmlFor="quick-party-postal" className="text-xs">
            {t("postalCode")}
          </Label>
          <Input
            id="quick-party-postal"
            value={form.postalCode}
            onChange={(e) => set("postalCode", e.target.value)}
            className="h-9 font-mono"
          />
        </div>
        <div className="col-span-2 space-y-1">
          <Label htmlFor="quick-party-city" className="text-xs">
            {t("city")}
          </Label>
          <Input
            id="quick-party-city"
            value={form.city}
            onChange={(e) => set("city", e.target.value)}
            className="h-9"
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="quick-party-phone" className="text-xs">
          {t("phone")}
        </Label>
        <Input
          id="quick-party-phone"
          value={form.phone}
          onChange={(e) => set("phone", e.target.value)}
          className="h-9"
        />
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t("back")}
        </Button>
        <Button type="submit" size="sm" disabled={savePending || !form.name.trim()}>
          {savePending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
