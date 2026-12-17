"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Download, Save } from "lucide-react";
import { exportJpkMagAction, saveTaxProfileAction } from "@/app/actions/warehouse/jpk";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { JpkTaxProfile } from "@/lib/warehouse/jpk-mag-xml";
import type { JpkWarehouseOption } from "@/server/services/jpk-mag.service";

type ProfileForm = Record<Exclude<keyof JpkTaxProfile, "jpk_mag_method">, string> & {
  jpk_mag_method: string;
};

const TEXT_FIELDS: Array<{ key: keyof ProfileForm; required: boolean; wide?: boolean }> = [
  { key: "full_name", required: true, wide: true },
  { key: "nip", required: true },
  { key: "regon", required: false },
  { key: "kod_urzedu", required: true },
  { key: "wojewodztwo", required: true },
  { key: "powiat", required: true },
  { key: "gmina", required: true },
  { key: "miejscowosc", required: true },
  { key: "kod_pocztowy", required: true },
  { key: "ulica", required: false },
  { key: "nr_domu", required: true },
  { key: "nr_lokalu", required: false },
];

function toForm(profile: JpkTaxProfile | null): ProfileForm {
  return {
    nip: profile?.nip ?? "",
    full_name: profile?.full_name ?? "",
    regon: profile?.regon ?? "",
    wojewodztwo: profile?.wojewodztwo ?? "",
    powiat: profile?.powiat ?? "",
    gmina: profile?.gmina ?? "",
    ulica: profile?.ulica ?? "",
    nr_domu: profile?.nr_domu ?? "",
    nr_lokalu: profile?.nr_lokalu ?? "",
    miejscowosc: profile?.miejscowosc ?? "",
    kod_pocztowy: profile?.kod_pocztowy ?? "",
    kod_urzedu: profile?.kod_urzedu ?? "",
    jpk_mag_method: String(profile?.jpk_mag_method ?? 2),
  };
}

function isoDate(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function previousMonth(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const to = new Date(now.getFullYear(), now.getMonth(), 0);
  return { from: isoDate(from), to: isoDate(to) };
}

export function JpkMagClient({
  initialProfile,
  warehouses,
  defaultWarehouseId,
  canManageProfile,
}: {
  initialProfile: JpkTaxProfile | null;
  warehouses: JpkWarehouseOption[];
  defaultWarehouseId: string | null;
  canManageProfile: boolean;
}) {
  const t = useTranslations("warehouseReports.jpkMag");
  const [profile, setProfile] = useState<JpkTaxProfile | null>(initialProfile);
  const [form, setForm] = useState<ProfileForm>(() => toForm(initialProfile));
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const [warehouseId, setWarehouseId] = useState<string>(defaultWarehouseId ?? "");
  const [{ from, to }, setPeriod] = useState(previousMonth);
  const [summary, setSummary] = useState<{
    count: number;
    sections: Record<string, number>;
  } | null>(null);
  const [isSaving, startSaving] = useTransition();
  const [isExporting, startExporting] = useTransition();

  const errorText = (code: string) =>
    t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unexpected");

  const saveProfile = () => {
    startSaving(async () => {
      const result = await saveTaxProfileAction(form);
      if ("error" in result) {
        setInvalidFields("fields" in result && result.fields ? result.fields : []);
        toast.error(errorText(result.error));
        return;
      }
      setInvalidFields([]);
      setProfile(result.data);
      setForm(toForm(result.data));
      toast.success(t("profileSaved"));
    });
  };

  const download = () => {
    startExporting(async () => {
      const result = await exportJpkMagAction({ warehouseId, dateFrom: from, dateTo: to });
      if ("error" in result) {
        toast.error(errorText(result.error));
        return;
      }
      const blob = new Blob([result.data.xml], { type: "application/xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.data.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setSummary({ count: result.data.documentCount, sections: result.data.sections });
    });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("exportTitle")}</CardTitle>
          <CardDescription>{t("exportDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!profile ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              {canManageProfile ? t("profileMissing") : t("profileMissingAskAdmin")}
            </p>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="jpk-warehouse">{t("warehouse")}</Label>
            <Select value={warehouseId} onValueChange={setWarehouseId}>
              <SelectTrigger id="jpk-warehouse">
                <SelectValue placeholder={t("warehousePlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="jpk-from">{t("dateFrom")}</Label>
              <Input
                id="jpk-from"
                type="date"
                value={from}
                onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="jpk-to">{t("dateTo")}</Label>
              <Input
                id="jpk-to"
                type="date"
                value={to}
                onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))}
              />
            </div>
          </div>
          <Button
            onClick={download}
            disabled={!profile || !warehouseId || !from || !to || isExporting}
          >
            <Download className="mr-2 h-4 w-4" />
            {isExporting ? t("downloading") : t("download")}
          </Button>
          {summary ? (
            <p className="text-sm text-muted-foreground">
              {summary.count === 0
                ? t("summaryEmpty")
                : t("summary", {
                    count: summary.count,
                    sections: Object.entries(summary.sections)
                      .map(([section, n]) => `${section} ${n}`)
                      .join(", "),
                  })}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{t("note")}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("profileTitle")}</CardTitle>
          <CardDescription>{t("profileDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveProfile();
            }}
          >
            {TEXT_FIELDS.map(({ key, required, wide }) => (
              <div key={key} className={wide ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
                <Label htmlFor={`jpk-${key}`}>
                  {t(`fields.${key}`)}
                  {required ? null : (
                    <span className="ml-1 text-muted-foreground">({t("optional")})</span>
                  )}
                </Label>
                <Input
                  id={`jpk-${key}`}
                  value={form[key]}
                  disabled={!canManageProfile}
                  aria-invalid={invalidFields.includes(key)}
                  className={invalidFields.includes(key) ? "border-destructive" : undefined}
                  placeholder={t.has(`hints.${key}`) ? t(`hints.${key}`) : undefined}
                  onChange={(e) => {
                    const value = e.target.value;
                    setForm((f) => ({ ...f, [key]: value }));
                    setInvalidFields((list) => list.filter((k) => k !== key));
                  }}
                />
              </div>
            ))}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="jpk-method">{t("fields.jpk_mag_method")}</Label>
              <Select
                value={form.jpk_mag_method}
                disabled={!canManageProfile}
                onValueChange={(value) => setForm((f) => ({ ...f, jpk_mag_method: value }))}
              >
                <SelectTrigger id="jpk-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["1", "2", "3", "4"].map((m) => (
                    <SelectItem key={m} value={m}>
                      {t(`methods.${m}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {canManageProfile ? (
              <div className="sm:col-span-2">
                <Button type="submit" variant="outline" disabled={isSaving}>
                  <Save className="mr-2 h-4 w-4" />
                  {isSaving ? t("saving") : t("saveProfile")}
                </Button>
              </div>
            ) : null}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
