"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field, Segmented } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { fetchAccounts } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { activeDimensions, useConfig } from "@/lib/api/config";
import { useConvertLead, type Lead } from "@/lib/api/leads";
import { usePageBanner } from "@/stores/page-banner";

/** Qualified lead -> account (new or existing) + optional contact, then
 *  optionally straight into a pre-filled opportunity form. */
export function ConvertLeadDialog({ lead, open, onClose }: { lead: Lead; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-2xl">{open ? <ConvertForm lead={lead} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function ConvertForm({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const router = useRouter();
  const config = useConfig();
  const convert = useConvertLead();
  const banner = usePageBanner();
  const [mode, setMode] = React.useState<"new" | "existing">("new");
  const [accountId, setAccountId] = React.useState<string | null>(null);
  const [industry, setIndustry] = React.useState("");
  const [geography, setGeography] = React.useState("");
  const [makeContact, setMakeContact] = React.useState(true);
  const [makeOpp, setMakeOpp] = React.useState(true);
  const [error, setError] = React.useState("");

  // Suggest linking when an account with the lead's company name already exists.
  React.useEffect(() => {
    fetchAccounts(lead.company, 5).then((page) => {
      const match = page.items.find((a) => a.name.toLowerCase() === lead.company.toLowerCase());
      if (match) {
        setMode("existing");
        setAccountId(match.id);
      }
    }, () => undefined);
  }, [lead.company]);

  // Industry / geography suggestions come from the Vertical / Geography dimensions when they exist.
  const valuesOf = (name: string) =>
    activeDimensions(config.data).find((d) => d.name.toLowerCase() === name)?.values.filter((v) => v.is_active).map((v) => v.label) ?? [];
  const industries = valuesOf("vertical");
  const geographies = valuesOf("geography");

  const submit = () => {
    if (mode === "existing" && !accountId) return setError("Select the account to link.");
    if (mode === "new" && (!industry.trim() || !geography.trim())) return setError("Industry and geography are required for the new account.");
    setError("");
    convert.mutate(
      {
        id: lead.id,
        account_id: mode === "existing" ? accountId : null,
        industry: mode === "new" ? industry.trim() : undefined,
        geography: mode === "new" ? geography.trim() : undefined,
        create_contact: makeContact,
      },
      {
        onSuccess: (result) => {
          banner.showSuccess("Lead converted.", { persistThroughNavigation: true });
          onClose();
          if (makeOpp) {
            const p = new URLSearchParams({ create: "1", account: result.account_id, lead: lead.id, name: `${lead.company} – ` });
            router.push(`/opportunities?${p.toString()}`);
          } else router.push(`/accounts/${result.account_id}`);
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : "Could not convert the lead."),
      }
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Convert {lead.name}</DialogTitle>
        <DialogDescription>{lead.company}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 py-2">
        {error ? <p className="rounded-md border border-red-200 bg-red-50 p-2.5 text-sm text-red-700">{error}</p> : null}
        <section className="rounded-xl border border-slate-200 p-4">
          <h3 className="mb-3 font-bold text-slate-900">1. Account</h3>
          <Segmented
            options={[
              { value: "new", label: "Create new account" },
              { value: "existing", label: "Link existing account" },
            ]}
            value={mode}
            onChange={setMode}
          />
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {mode === "new" ? (
              <>
                <Field label="Account name">
                  <Input className="h-11" value={lead.company} disabled />
                </Field>
                <Field label="Geography" htmlFor="cv-geo" required>
                  <SuggestInput id="cv-geo" value={geography} onChange={setGeography} options={geographies} />
                </Field>
                <Field label="Industry" htmlFor="cv-ind" required>
                  <SuggestInput id="cv-ind" value={industry} onChange={setIndustry} options={industries} />
                </Field>
              </>
            ) : (
              <Field label="Existing account" required className="sm:col-span-3">
                <AccountCombo value={accountId} onChange={setAccountId} />
              </Field>
            )}
          </div>
        </section>
        <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4">
          <Checkbox checked={makeContact} onCheckedChange={(v) => setMakeContact(v === true)} />
          <span>
            <span className="block font-bold text-slate-900">2. Create contact</span>
            <span className="block text-sm text-slate-500">
              {lead.name} · {lead.designation || "no designation"} · {lead.email || lead.phone || "no contact details"}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4">
          <Checkbox checked={makeOpp} onCheckedChange={(v) => setMakeOpp(v === true)} />
          <span>
            <span className="block font-bold text-slate-900">3. Create an opportunity (optional)</span>
            <span className="block text-sm text-slate-500">Opens the opportunity form pre-filled with the account and this lead.</span>
          </span>
        </label>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={convert.isPending}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={convert.isPending}>
          {convert.isPending ? <ButtonSpinner /> : null}
          Convert lead
        </Button>
      </DialogFooter>
    </>
  );
}

/** A select when the configuration offers values, a text box otherwise. */
function SuggestInput({ id, value, onChange, options }: { id: string; value: string; onChange: (v: string) => void; options: string[] }) {
  if (!options.length) return <Input id={id} className="h-11" value={value} onChange={(e) => onChange(e.target.value)} />;
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Select…</option>
      {options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </NativeSelect>
  );
}
