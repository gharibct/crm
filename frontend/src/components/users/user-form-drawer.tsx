"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { EntryFields, type FieldDef, useEntryValues } from "@/components/forms/entry-form";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { NativeSelect } from "@/components/ui/native-select";
import { useSalesOrganizations, useVisibilityProfiles } from "@/lib/api/access";
import { ApiError } from "@/lib/api/client";
import {
  USER_TYPE_LABELS,
  type User,
  type UserType,
  useCreateUser,
  useRoles,
  useSetUserPassword,
  useUpdateUser,
} from "@/lib/api/users";
import { roleDisplayName } from "@/lib/role-labels";
import { useSession } from "@/stores/session";
import { usePageBanner } from "@/stores/page-banner";

const PASSWORD_MIN_LENGTH = 8; // keep in step with backend schemas/users.py
const DEFAULT_ROLE = "SALESPERSON"; // seeded role code; roles are configuration

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

// Add / edit a user in the right drawer. `user === null` means "create". The
// username is the sign-in identifier and is fixed once created.
export function UserFormDrawer({
  open,
  user,
  onClose,
}: {
  open: boolean;
  user: User | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        {/* Unmounted while closed, so the form re-seeds from props on every open. */}
        <UserForm user={user} onClose={onClose} />
      </SheetContent>
    </Sheet>
  );
}

function UserForm({ user, onClose }: { user: User | null; onClose: () => void }) {
  const roles = useRoles();
  const me = useSession((s) => s.user);
  const create = useCreateUser();
  const update = useUpdateUser();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  // The server refuses self-deactivation / self-demotion; don't offer it.
  const isSelf = !!user && user.id === me?.id;

  const defaultRoleId = roles.data?.find((r) => r.code === DEFAULT_ROLE)?.id ?? "";
  const { values, set } = useEntryValues({
    full_name: user?.full_name ?? "",
    job_title: user?.job_title ?? "",
    email: user?.email ?? "",
    ldap_username: user?.ldap_username ?? "",
    role_id: user?.role_id ?? "",
  });
  const roleId = values.role_id || defaultRoleId;
  const [isActive, setIsActive] = React.useState(user?.is_active ?? true);
  // Data visibility classification (docs/user-access-data-visibility.md, section 2). The server validates it
  // (organization, reporting manager in the same organization, no loops) and rebuilds visibility on save.
  const [access, setAccess] = React.useState({
    user_type: (user?.user_type ?? "") as UserType | "",
    sales_org_id: user?.sales_org_id ?? "",
    reports_to_id: user?.reports_to_id ?? null,
    visibility_profile_id: user?.visibility_profile_id ?? "",
  });
  const orgs = useSalesOrganizations();
  const profiles = useVisibilityProfiles();
  const isHead = !!user && (orgs.data ?? []).some((o) => o.head_user_id === user.id);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const defs: FieldDef[] = [
    { key: "full_name", label: "Full name", kind: "text", mandatory: true, fullWidth: true },
    { key: "job_title", label: "Job title", kind: "text", fullWidth: true },
    ...(user
      ? []
      : [
          {
            key: "ldap_username",
            label: "Username",
            kind: "text",
            mandatory: true,
            hint: "Sign-in identifier. Cannot be changed later.",
          } satisfies FieldDef,
        ]),
    { key: "email", label: "Email", kind: "text", mandatory: true },
    {
      key: "role_id",
      label: "Role",
      kind: "select",
      mandatory: true,
      choices: (roles.data ?? []).map((r) => ({ value: r.id, label: roleDisplayName(r) })),
    },
  ];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!values.full_name?.trim()) next.full_name = "Full name is required.";
    if (!user && !values.ldap_username?.trim()) next.ldap_username = "Username is required.";
    if (!values.email?.trim()) next.email = "Email is required.";
    else if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) next.email = "Enter a valid email address.";
    if (!roleId) next.role_id = "Role is required.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const onError = (err: Error) => banner.showError(errorMessage(err, "Could not save the user."));
    const sales = access.user_type === "SALES";
    const base = {
      full_name: values.full_name.trim(),
      job_title: values.job_title?.trim() || null,
      email: values.email.trim(),
      role_id: roleId,
      user_type: access.user_type || null,
      sales_org_id: sales ? access.sales_org_id || null : null,
      reports_to_id: sales ? access.reports_to_id : null,
      visibility_profile_id: sales ? access.visibility_profile_id || null : null,
    };

    if (user) {
      // Self edits omit role and status: the server rejects changing them.
      const payload = isSelf
        ? { full_name: base.full_name, job_title: base.job_title, email: base.email, user_type: base.user_type,
            sales_org_id: base.sales_org_id, reports_to_id: base.reports_to_id, visibility_profile_id: base.visibility_profile_id }
        : { ...base, is_active: isActive };
      update.mutate(
        { id: user.id, payload },
        {
          onSuccess: () => {
            banner.showSuccess(`${user.full_name} updated.`);
            onClose();
          },
          onError,
        },
      );
    } else {
      create.mutate(
        { ...base, ldap_username: values.ldap_username.trim(), is_active: isActive },
        {
          onSuccess: (created) => {
            banner.showSuccess(`${created.full_name} added.`);
            onClose();
          },
          onError,
        },
      );
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{user ? `Edit ${user.full_name}` : "New user"}</SheetTitle>
        <SheetDescription>
          {user ? `Username: ${user.ldap_username}` : "Users must exist here before they can sign in."}
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        <EntryFields defs={defs} values={values} set={set} errors={errors} columns={2} />

        {isSelf ? null : (
          <div className="mt-6 flex items-center gap-2">
            <Checkbox
              id="is_active"
              checked={isActive}
              onCheckedChange={(checked) => setIsActive(checked === true)}
            />
            <Label htmlFor="is_active" className="text-sm font-semibold text-ink">
              Active (can sign in)
            </Label>
          </div>
        )}
        {isSelf ? (
          <p className="mt-6 text-xs text-field-placeholder italic">
            You can&apos;t change your own role or deactivate yourself.
          </p>
        ) : null}

        <section className="mt-8 border-t border-line-soft pt-4">
          <h3 className="text-sm font-bold text-ink">Data visibility</h3>
          <p className="mb-3 text-xs text-ink-muted">
            Sales Users see their own and their reportees&apos; records; Corporate Users see what their Corporate Teams grant.
            Not classified: own records only.
          </p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-4">
            <Field label="User type" htmlFor="user_type">
              <NativeSelect
                id="user_type"
                value={access.user_type}
                onChange={(e) => setAccess({ ...access, user_type: e.target.value as UserType | "" })}
              >
                <option value="">Not classified</option>
                {(Object.keys(USER_TYPE_LABELS) as UserType[]).map((t) => (
                  <option key={t} value={t}>{USER_TYPE_LABELS[t]}</option>
                ))}
              </NativeSelect>
            </Field>
            {access.user_type === "SALES" ? (
              <>
                <Field label="Sales Organization" htmlFor="sales_org_id" required>
                  <NativeSelect
                    id="sales_org_id"
                    value={access.sales_org_id}
                    onChange={(e) => setAccess({ ...access, sales_org_id: e.target.value, reports_to_id: null })}
                  >
                    <option value="">Select…</option>
                    {(orgs.data ?? []).filter((o) => o.is_active || o.id === access.sales_org_id).map((o) => (
                      <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field
                  label="Reporting manager"
                  required={!isHead}
                  hint={isHead ? "The organization's Sales Head has no reporting manager." : "A Sales User of the same organization."}
                  className="col-span-2"
                >
                  <ResourcePicker
                    value={access.reports_to_id}
                    onChange={(id) => setAccess({ ...access, reports_to_id: id })}
                    userType="SALES"
                    salesOrgId={access.sales_org_id || undefined}
                    disabled={isHead || !access.sales_org_id}
                    placeholder={access.sales_org_id ? "Search the organization…" : "Select the organization first"}
                  />
                </Field>
                <Field label="Data visibility profile" htmlFor="visibility_profile_id" hint="Extra read-only visibility; it also reaches every manager above." className="col-span-2">
                  <NativeSelect
                    id="visibility_profile_id"
                    value={access.visibility_profile_id}
                    onChange={(e) => setAccess({ ...access, visibility_profile_id: e.target.value })}
                  >
                    <option value="">None (hierarchy only)</option>
                    {(profiles.data ?? []).filter((p) => p.is_active || p.id === access.visibility_profile_id).map((p) => (
                      <option key={p.id} value={p.id}>{`${p.code} · ${p.name}`}</option>
                    ))}
                  </NativeSelect>
                </Field>
              </>
            ) : null}
          </div>
        </section>

        {user ? <PasswordSection user={user} /> : null}
      </div>

      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {user ? "Save changes" : "Create user"}
        </Button>
      </SheetFooter>
    </form>
  );
}

// Admin reset of the local password. Only meaningful when the backend runs with
// AUTH_TYPE=password; under Entra / no_password the value is stored but unused.
function PasswordSection({ user }: { user: User }) {
  const setPassword = useSetUserPassword();
  const banner = usePageBanner();
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState("");

  const apply = () => {
    if (value.length < PASSWORD_MIN_LENGTH) {
      setError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    setError("");
    setPassword.mutate(
      { id: user.id, password: value },
      {
        onSuccess: () => {
          setValue("");
          banner.showSuccess(`Password set for ${user.full_name}.`);
        },
        onError: (err) => banner.showError(errorMessage(err, "Could not set the password.")),
      },
    );
  };

  return (
    <div className="mt-8 border-t border-line-soft pt-4">
      <Field
        label="Local password"
        htmlFor="new_password"
        error={error || undefined}
        hint={`${user.password_set ? "A password is set." : "No password set."} Only used when the app runs with AUTH_TYPE=password.`}
      >
        <div className="flex gap-2">
          <Input
            id="new_password"
            type="password"
            autoComplete="new-password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            // Enter here must not submit the user form.
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                apply();
              }
            }}
            placeholder="New password"
            className="h-11"
          />
          <Button type="button" variant="secondary" onClick={apply} disabled={setPassword.isPending || !value}>
            {setPassword.isPending ? <ButtonSpinner /> : null}
            Set
          </Button>
        </div>
      </Field>
    </div>
  );
}
