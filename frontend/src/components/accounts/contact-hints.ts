// Pure data-quality helpers shared by the Contacts preview panel and the contact drawer
// (design-ideas/customers REVIEW items 22, 24 and 26). All of them are advisory: nothing here blocks a save.

/** Departments a job title usually belongs to. Matched on the configured department's label (the
 *  list is Administrator-managed), so a renamed or removed department simply produces no warning. */
const TITLE_DEPARTMENTS: { department: string; title: RegExp }[] = [
  { department: "Finance", title: /\b(cfo|finance|financial|accountant|accounts|accounting|treasur\w*|controller|risk)\b/i },
  { department: "Procurement", title: /\b(procurement|purchas\w*|sourcing|buyer)\b/i },
  { department: "IT", title: /\b(cio|cto|ciso|it|information|infrastructure|security|technology)\b/i },
];

/** A warning when the title points at another department than the one chosen, else null. */
export function departmentMismatch(designation: string | null | undefined, department: string | null | undefined): string | null {
  const title = (designation ?? "").trim();
  if (!title || !department || department === "Other") return null;
  const rule = TITLE_DEPARTMENTS.find((r) => r.title.test(title));
  if (!rule || rule.department === department) return null;
  return `The title ${title} usually sits in ${rule.department}, not ${department}. Check the department.`;
}

export const domainOf = (v: string | null | undefined): string =>
  (v ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];

/** The email's domain when it differs from the account website's, else null (no website or no email: nothing to compare). */
export function foreignEmailDomain(email: string | null | undefined, website: string | null | undefined): string | null {
  const emailDomain = (email ?? "").includes("@") ? email!.split("@").pop()!.trim().toLowerCase() : "";
  const siteDomain = domainOf(website);
  if (!emailDomain || !siteDomain || emailDomain === siteDomain || emailDomain.endsWith(`.${siteDomain}`)) return null;
  return emailDomain;
}

// Dialling codes are not region defaults (A4 stays not approved): the code comes from the account's own
// phone number, which a person entered by hand. Longest prefix wins, so +971 is not read as +9.
const DIAL_CODES = ["971", "966", "968", "974", "973", "965", "962", "961", "20", "27", "91", "92", "65", "60", "61", "62", "63", "44", "49", "33", "81", "86", "1"];

/** "+966" from "+966 11 555 0100" (or "+966115550100"), or null when the number has no international prefix. */
export function dialCodeOf(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").trim();
  if (!digits.startsWith("+")) return null;
  const rest = digits.slice(1).replace(/\D/g, "");
  const code = [...DIAL_CODES].sort((a, b) => b.length - a.length).find((c) => rest.startsWith(c));
  return code ? `+${code}` : null;
}

/** A stored number split for the prefixed input: the dial code is shown as an add-on only when the
 *  number is empty or already starts with it; anything else is edited as a whole. */
export function splitPhone(value: string, dial: string | null): { addon: string | null; rest: string } {
  if (!dial) return { addon: null, rest: value };
  const v = value.trim();
  if (!v) return { addon: dial, rest: "" };
  if (v.startsWith(dial)) return { addon: dial, rest: v.slice(dial.length).trim() };
  return { addon: null, rest: value };
}

export function joinPhone(addon: string | null, rest: string): string {
  const r = rest.trim();
  if (r.startsWith("+")) return r; // pasted with its own code: the add-on steps aside
  return addon && r ? `${addon} ${r}` : r;
}
