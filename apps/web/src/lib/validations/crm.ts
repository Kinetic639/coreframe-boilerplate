import { z } from "zod";
import { normalizeBankAccount, normalizeTaxId, taxIdProblem } from "@/lib/crm/tax-id";

export const crmPartyKindSchema = z.enum(["organization", "individual"]);
export const crmPartyStatusSchema = z.enum(["active", "inactive", "archived"]);
export const crmPartyRoleSchema = z.enum([
  "supplier",
  "client",
  "contractor",
  "vendor",
  "partner",
  "receiver",
  "payer",
  "other",
]);
export const crmContactVisibilitySchema = z.enum(["private", "branch", "organization"]);
export const crmBuiltInRelationshipSchema = z.enum([
  "primary",
  "billing",
  "sales",
  "technical",
  "owner",
  "representative",
  "other",
]);
/** A person role the organization added in the CRM settings ("x_serwis"). */
export const CRM_CUSTOM_ROLE_KEY = /^x_[a-z0-9_]{1,40}$/;
export const crmCustomRelationshipSchema = z.string().regex(CRM_CUSTOM_ROLE_KEY);
/** A built-in person role or one from the CRM settings (the database checks it exists). */
export const crmPartyContactRelationshipSchema = z.union([
  crmBuiltInRelationshipSchema,
  crmCustomRelationshipSchema,
]);
export const crmPartyAddressTypeSchema = z.enum([
  "registered",
  "billing",
  "shipping",
  "correspondence",
  "other",
]);

const optionalTrimmed = z
  .string()
  .trim()
  .transform((value) => (value.length > 0 ? value : null))
  .nullable()
  .optional();

const crmPartyAddressFieldsSchema = z.object({
  address_type: crmPartyAddressTypeSchema.default("registered"),
  is_default: z.boolean().default(false),
  country: optionalTrimmed,
  city: optionalTrimmed,
  postal_code: optionalTrimmed,
  street: optionalTrimmed,
  building_number: optionalTrimmed,
  unit_number: optionalTrimmed,
  region: optionalTrimmed,
});

/** A new person's fields, when they are added straight on a counterparty. */
export const crmNewPartyContactSchema = z
  .object({
    first_name: optionalTrimmed,
    last_name: optionalTrimmed,
    display_name: optionalTrimmed,
    email: optionalTrimmed,
    phone: optionalTrimmed,
    mobile: optionalTrimmed,
    job_title: optionalTrimmed,
    notes: optionalTrimmed,
  })
  .refine((value) => Boolean(value.display_name || value.first_name || value.last_name), {
    message: "Name is required",
  });

const linkFields = {
  relationship_type: crmPartyContactRelationshipSchema.default("primary"),
  is_primary: z.boolean().default(false),
};

/** A person on a new counterparty: an existing contact, an employee or a new person. */
export const crmPartyContactEntrySchema = z.union([
  z.object({ contact_id: z.string().uuid(), ...linkFields, notes: optionalTrimmed }),
  z.object({ user_id: z.string().uuid(), ...linkFields }),
  z.object({ contact: crmNewPartyContactSchema, ...linkFields }),
]);

/** A NIP with a wrong check digit is refused; other ids are kept as typed. */
const taxIdField = optionalTrimmed.superRefine((value, ctx) => {
  if (value && taxIdProblem(value)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "crm_invalid_tax_id" });
  }
});

const countryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/);
const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/);

const tagsField = z
  .array(z.string().trim().min(1).max(40))
  .max(30)
  .transform((tags) => Array.from(new Set(tags)));

const bankAccountFieldsSchema = z.object({
  account_number: z
    .string()
    .trim()
    .transform((value) => normalizeBankAccount(value) ?? "")
    .refine((value) => /^[A-Z0-9]{8,34}$/.test(value), { message: "crm_invalid" }),
  bank_name: optionalTrimmed,
  currency: currencyCode.nullable().optional(),
  is_default: z.boolean().default(false),
  notes: optionalTrimmed,
  /** Set when the number came from (or was checked on) the VAT white list. */
  whitelist_verified_at: z.string().datetime().nullable().optional(),
});

export const createCrmPartySchema = z.object({
  party_kind: crmPartyKindSchema.default("organization"),
  display_name: z.string().trim().min(1).max(300),
  legal_name: optionalTrimmed,
  tax_id: taxIdField,
  vat_id: optionalTrimmed,
  regon: optionalTrimmed,
  krs: optionalTrimmed,
  email: optionalTrimmed,
  phone: optionalTrimmed,
  website: optionalTrimmed,
  logo_storage_path: optionalTrimmed,
  status: crmPartyStatusSchema.default("active"),
  notes: optionalTrimmed,
  account_manager_user_id: z.string().uuid().nullable().optional(),
  /** The head office when this counterparty is one of its branches. */
  parent_party_id: z.string().uuid().nullable().optional(),
  /** The organization's own branch this counterparty stands for. */
  own_branch_id: z.string().uuid().nullable().optional(),
  country_code: countryCode.optional(),
  default_payment_days: z.number().int().min(0).max(365).nullable().optional(),
  default_currency: currencyCode.nullable().optional(),
  tags: tagsField.optional(),
  /** The VAT status the registry answered (Biała lista, VIES), with when. */
  vat_status: z.enum(["active", "exempt", "not_registered", "invalid"]).nullable().optional(),
  vat_status_checked_at: z.string().datetime().nullable().optional(),
  /** Left out: the default roles from the CRM settings. */
  roles: z.array(crmPartyRoleSchema).min(1).optional(),
  addresses: z.array(crmPartyAddressFieldsSchema).max(20).default([]),
  contacts: z.array(crmPartyContactEntrySchema).max(50).default([]),
  bank_accounts: z.array(bankAccountFieldsSchema).max(20).default([]),
});

export const updateCrmPartySchema = createCrmPartySchema
  .omit({ roles: true, addresses: true, contacts: true, bank_accounts: true })
  .partial()
  .extend({
    id: z.string().uuid(),
    roles: z.array(crmPartyRoleSchema).min(1).optional(),
  });

export const createCrmContactSchema = z.object({
  linked_user_id: z.string().uuid().nullable().optional(),
  /** Left out: the default visibility from the CRM settings. */
  visibility_scope: crmContactVisibilitySchema.optional(),
  owner_user_id: z.string().uuid().nullable().optional(),
  branch_id: z.string().uuid().nullable().optional(),
  first_name: optionalTrimmed,
  last_name: optionalTrimmed,
  display_name: z.string().trim().min(1).max(300),
  email: optionalTrimmed,
  phone: optionalTrimmed,
  mobile: optionalTrimmed,
  avatar_storage_path: optionalTrimmed,
  job_title: optionalTrimmed,
  notes: optionalTrimmed,
  /** External contacts only (employees have none). */
  tags: tagsField.optional(),
});

export const updateCrmContactSchema = createCrmContactSchema.partial().extend({
  id: z.string().uuid(),
});

export const linkCrmPartyContactSchema = z.object({
  party_id: z.string().uuid(),
  contact_id: z.string().uuid(),
  relationship_type: crmPartyContactRelationshipSchema.default("primary"),
  is_primary: z.boolean().default(false),
  notes: optionalTrimmed,
});

export const unlinkCrmPartyContactSchema = z.object({
  party_id: z.string().uuid(),
  link_id: z.string().uuid(),
});

export const createCrmPartyAddressSchema = crmPartyAddressFieldsSchema.extend({
  party_id: z.string().uuid(),
});

export const updateCrmPartyAddressSchema = createCrmPartyAddressSchema.extend({
  address_id: z.string().uuid(),
});

export const updateCrmPartyContactLinkSchema = z.object({
  party_id: z.string().uuid(),
  link_id: z.string().uuid(),
  relationship_type: crmPartyContactRelationshipSchema.optional(),
  is_primary: z.boolean().optional(),
  notes: optionalTrimmed,
});

export const createCrmPartyContactSchema = z.object({
  party_id: z.string().uuid(),
  contact: crmNewPartyContactSchema,
  ...linkFields,
});

export const linkCrmPartyMemberSchema = z.object({
  party_id: z.string().uuid(),
  user_id: z.string().uuid(),
  ...linkFields,
});

export const createCrmPartyBankAccountSchema = bankAccountFieldsSchema.extend({
  party_id: z.string().uuid(),
});

export const updateCrmPartyBankAccountSchema = createCrmPartyBankAccountSchema.extend({
  bank_account_id: z.string().uuid(),
});

export const deleteCrmPartyBankAccountSchema = z.object({
  party_id: z.string().uuid(),
  bank_account_id: z.string().uuid(),
});

export const findCrmPartyDuplicatesSchema = z
  .object({
    tax_id: z.string().trim().max(40).nullable().optional(),
    name: z.string().trim().max(300).nullable().optional(),
    exclude_id: z.string().uuid().nullable().optional(),
  })
  .refine((value) => Boolean(normalizeTaxId(value.tax_id) || value.name), {
    message: "crm_invalid",
  });

export const mergeCrmPartiesSchema = z
  .object({
    target_id: z.string().uuid(),
    source_id: z.string().uuid(),
  })
  .refine((value) => value.target_id !== value.source_id, { message: "crm_merge_invalid" });

/**
 * A counterparty added from a warehouse document (create-only permission):
 * name, NIP, registered address and the supplier or client role. The same
 * NIP already in the CRM returns that counterparty instead.
 */
export const quickCreateCrmPartySchema = z.object({
  party_kind: crmPartyKindSchema.default("organization"),
  display_name: z.string().trim().min(1).max(300),
  legal_name: optionalTrimmed,
  tax_id: taxIdField,
  regon: optionalTrimmed,
  krs: optionalTrimmed,
  email: optionalTrimmed,
  phone: optionalTrimmed,
  country_code: countryCode.optional(),
  vat_status: z.enum(["active", "exempt", "not_registered", "invalid"]).nullable().optional(),
  role: z.enum(["supplier", "client"]).default("supplier"),
  address: z
    .object({
      street: optionalTrimmed,
      building_number: optionalTrimmed,
      unit_number: optionalTrimmed,
      postal_code: optionalTrimmed,
      city: optionalTrimmed,
      country: optionalTrimmed,
    })
    .nullable()
    .optional(),
});

export const crmRegistryLookupSchema = z.object({
  tax_id: z.string().trim().min(2).max(40),
});

export const crmMemberSearchSchema = z.object({
  query: z.string().trim().max(100).nullable().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export const deleteCrmPartyAddressSchema = z.object({
  party_id: z.string().uuid(),
  address_id: z.string().uuid(),
});

/** CRM settings of an organization (one form; every field is saved). */
export const crmSettingsSchema = z.object({
  default_party_roles: z
    .array(crmPartyRoleSchema)
    .min(1)
    .max(8)
    .transform((roles) => Array.from(new Set(roles))),
  default_contact_visibility: crmContactVisibilitySchema,
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(100)
    .transform((tags) => Array.from(new Set(tags))),
  contact_roles: z
    .array(
      z.object({
        key: crmCustomRelationshipSchema,
        label: z.string().trim().min(1).max(60),
      })
    )
    .max(30)
    .refine((roles) => new Set(roles.map((role) => role.key)).size === roles.length, {
      message: "crm_duplicate",
    }),
  private_contacts_visible_to: z.enum(["owner", "managers"]),
  branch_contacts_visible_to: z.enum(["branch", "organization"]),
});

export const crmImportModeSchema = z.enum(["skip", "update"]);

export const crmImportSchema = z.object({
  csv: z
    .string()
    .min(1)
    .max(5 * 1024 * 1024),
  on_duplicate: crmImportModeSchema.default("skip"),
});

export const createWarehouseItemSupplierSchema = z.object({
  item_id: z.string().uuid(),
  party_id: z.string().uuid(),
  is_primary: z.boolean().default(false),
  supplier_sku: optionalTrimmed,
  lead_time_days: z.number().int().nonnegative().nullable().optional(),
  minimum_order_quantity: z.number().nonnegative().nullable().optional(),
  purchase_price: z.number().nonnegative().nullable().optional(),
  currency_code: optionalTrimmed,
});

export const updateWarehouseItemSupplierSchema = createWarehouseItemSupplierSchema
  .omit({ party_id: true })
  .partial()
  .extend({
    id: z.string().uuid(),
    item_id: z.string().uuid(),
  });

export type CreateCrmPartyInput = z.infer<typeof createCrmPartySchema>;
export type UpdateCrmPartyInput = z.infer<typeof updateCrmPartySchema>;
export type CreateCrmContactInput = z.infer<typeof createCrmContactSchema>;
export type UpdateCrmContactInput = z.infer<typeof updateCrmContactSchema>;
export type LinkCrmPartyContactInput = z.infer<typeof linkCrmPartyContactSchema>;
export type UnlinkCrmPartyContactInput = z.infer<typeof unlinkCrmPartyContactSchema>;
export type CreateCrmPartyAddressInput = z.infer<typeof createCrmPartyAddressSchema>;
export type UpdateCrmPartyAddressInput = z.infer<typeof updateCrmPartyAddressSchema>;
export type UpdateCrmPartyContactLinkInput = z.infer<typeof updateCrmPartyContactLinkSchema>;
export type CreateCrmPartyContactInput = z.infer<typeof createCrmPartyContactSchema>;
export type LinkCrmPartyMemberInput = z.infer<typeof linkCrmPartyMemberSchema>;
export type CreateCrmPartyBankAccountInput = z.infer<typeof createCrmPartyBankAccountSchema>;
export type UpdateCrmPartyBankAccountInput = z.infer<typeof updateCrmPartyBankAccountSchema>;
export type DeleteCrmPartyBankAccountInput = z.infer<typeof deleteCrmPartyBankAccountSchema>;
export type FindCrmPartyDuplicatesInput = z.infer<typeof findCrmPartyDuplicatesSchema>;
export type MergeCrmPartiesInput = z.infer<typeof mergeCrmPartiesSchema>;
export type QuickCreateCrmPartyInput = z.input<typeof quickCreateCrmPartySchema>;
export type QuickCreateCrmPartyData = z.infer<typeof quickCreateCrmPartySchema>;
export type CrmRegistryLookupInput = z.infer<typeof crmRegistryLookupSchema>;
export type CrmMemberSearchInput = z.infer<typeof crmMemberSearchSchema>;
export type DeleteCrmPartyAddressInput = z.infer<typeof deleteCrmPartyAddressSchema>;
export type CreateWarehouseItemSupplierInput = z.infer<typeof createWarehouseItemSupplierSchema>;
export type UpdateWarehouseItemSupplierInput = z.infer<typeof updateWarehouseItemSupplierSchema>;
export type CrmPartyRole = z.infer<typeof crmPartyRoleSchema>;
export type CrmSettingsInput = z.infer<typeof crmSettingsSchema>;
export type CrmImportMode = z.infer<typeof crmImportModeSchema>;
export type CrmImportInput = z.input<typeof crmImportSchema>;
export type CrmContactVisibility = z.infer<typeof crmContactVisibilitySchema>;
