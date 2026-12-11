# Roles and permissions

How access works in Ambra after the roles rebuild (stages 1–5, December 2026), and
what to do when a module gets a new permission.

## The model in one paragraph

A person gets access through **roles** only. A role says, for each module, which
**access level** the person has (Brak, Podgląd, Pracownik, Kierownik…), plus optional
extra permissions under "Zaawansowane". A role is given **for the whole organization or
for chosen branches**. The organization's **plan** decides which modules exist at all.
A person can use a module when the plan has it and one of their roles gives a level in it.
There are no per-person exceptions.

## Where things live

| Piece                               | Where                                                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Permission catalog                  | `permissions` table; slugs also in `packages/contracts/src/permissions.ts`                                     |
| Access levels per module            | `packages/contracts/src/access-levels.ts` (manifest) and the `module_access_levels` table                      |
| Starter roles for new organizations | `ROLE_TEMPLATES` in the manifest and the `role_templates` table; `seed_organization_access(org)` creates them  |
| A role                              | `roles` (`access` jsonb, `extra_permissions`, `template_key`) and the rows it expands to in `role_permissions` |
| Who has which role, where           | `user_role_assignments` (`scope` = `org` or `branch`)                                                          |
| The result                          | `user_effective_permissions`, written by `compile_user_permissions(user, org)`                                 |

Everything after the role is automatic: saving a role (`set_role_access` /
`set_role_permissions`), assigning it, adding a permission to the catalog or a member
joining recompiles the people it touches. The owner (`org_owner`) always holds the whole
catalog, so new permissions reach owners without any step.

## Checking access

| Where                                                                       | Use                                                                                         |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| RLS, row that belongs to a branch                                           | `has_branch_permission(org, branch_id, slug)` or `has_row_permission(org, branch_id, slug)` |
| RLS, data shared by the organization (catalogs, parties, settings you read) | `has_permission_anywhere(org, slug)`                                                        |
| RLS, organization settings and administration                               | `has_permission(org, slug)` (organization-wide grants only)                                 |
| RLS, a child row without `branch_id`                                        | `has_row_permission(org, <parent>_branch_id(parent_id), slug)`                              |
| Server actions                                                              | `checkPermission(snapshot, slug)` on the dashboard context (organization + active branch)   |
| UI                                                                          | `usePermissions().can(slug)`                                                                |
| A given user without a session (feeds, jobs)                                | `user_has_effective_permission(user, org, slug)`                                            |

`has_row_permission` treats a row with no branch as shared: the permission anywhere in the
organization is enough. A role given only in Gdańsk therefore opens the product catalog
and Gdańsk's documents, but not Gdynia's.

## Adding a permission to a module

1. **Migration**: insert the slug into `permissions` (with category and Polish/English
   names) and a row into `module_access_levels` for the level that should give it:
   ```sql
   INSERT INTO public.module_access_levels (module, level, rank, erp, permission_slug) VALUES
     ('warehouse', 'worker', 2, true, 'warehouse.labels.print')
   ON CONFLICT DO NOTHING;
   ```
   Then call `apply_role_access` for roles that use levels (or rely on the catalog trigger
   for owners). Roles saved by level pick the new permission up on their next compile.
2. **Manifest**: add the slug to the same level's `adds` in
   `packages/contracts/src/access-levels.ts`, and the constant to
   `packages/contracts/src/permissions.ts`.
3. **Labels**: a human name under `modules.organizationManagement.roles.catalog.perms` (key from `permissionLabelKey(slug)`) in
   `apps/web/messages/{pl,en}.json` if the slug shows up in "Zaawansowane".
4. **Policies and code**: check it with the helpers above.

`src/lib/permissions/__tests__/access-levels-manifest.test.ts` compares the manifest with
every `INSERT INTO public.module_access_levels` in the migrations, and
`permission-catalog-consistency.test.ts` fails when code or RLS uses a slug the catalog
doesn't have.

## Adding a module

Add an `AccessModuleDef` (levels, `erp`, `planModule`) to the manifest and its rows to
`module_access_levels` in a migration. The role editor, invitation preview, member
"Co ta osoba może" table and the no-access screen read the manifest, so they show the
new module without further changes.
