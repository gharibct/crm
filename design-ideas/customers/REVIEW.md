# Customers review: Accounts, Contacts, Customer Orders

Reviewed on 4 Nov 2026 against the live app (localhost:3000) and the `customers` design file (7 screens). The design files sit beside this note. Where a design differs from `CLAUDE.md`, follow `CLAUDE.md`.

## Accounts (`/accounts`, `/accounts/[id]`)

### List
1. Status (Approved / Fresh / Inactive), Lifecycle and Engagement appear as three pills on every row, and almost every row reads "Approved · Customer · Active". **Show one lifecycle pill and mention status only when it isn't Approved** (e.g. "Fresh · not approved").
2. The page has no summary cards or totals. **Add group cards** (All, Customers, Prospects, Strategic, Need attention) **and a totals row** for open pipeline and customer value. Open pipeline adds up to $7.07M, which matches the Pipeline dashboard.
3. **"Need attention" should flag:**
   - Fresh accounts waiting for approval (Horizon Logistics).
   - Customers with a won deal but only a draft order. Al Noor, Bharat and Oman show $0 customer value even though deals were won.
   - Customers with no interaction for more than 60 days (Gulf National Bank 67 days, Indus 72 days).
4. Last interaction shows only a date. **Show how long ago it was** ("67 days ago") and highlight stale ones.
5. **Add quick actions on each row:** Log activity and New initiative.
6. **"Vertical" is missing** for Horizon Logistics; show "Vertical not set" instead of a blank.

### Detail
7. **"Last interaction 29 Aug"** although Gulf – ERP Upgrade was won on 30 Oct, which suggests activities aren't being logged. Add a nudge banner with a Log activity button.
8. **Order value by year mixes calendar and financial years** ("CY2023" next to "FY26-27"). 1 Jun 2023 falls in **FY23-24**.
9. **Header buttons:** the Delete icon sits next to the primary action. **Move Change status and Delete into a ⋯ menu**, keeping Delete behind a confirmation dialog.
10. **Add Log activity** (call / email / meeting / note / task) **to the header and as a highlighted card in the right column.** Recording from the account must be one click.
11. **Tabs:** drop Audit from the tab bar to match the initiative page and reach it from the ⋯ menu. Add an Overview tab with people (and role coverage), initiatives and orders.
12. **Data:** Gulf National Bank's phone is +971 (UAE) for a Riyadh HQ.

### Add / edit drawer (keep the drawer)
13. **Check for duplicates while typing the name** ("Gulf Nat" → Gulf National Bank exists).
14. **Account type** has 3 values: use segmented buttons instead of a dropdown.
15. **Set currency and dialling code from the region** (Saudi Arabia → SAR, +966). The user can still override them.
16. **Group fields into sections:** Organisation, Location, Contact details, Ownership, and "Set by Sales Head or Administrator" (Strategic, Customer since). The last section shows read-only for other roles.
17. **Explain the approval path in the subtitle:** new accounts start Fresh, and a Sales Head approves them.

## Contacts (`/contacts`, `/contacts/[id]`)

18. **The list only filters by Status.** Add Role and search by account, plus a **By account** grouping that shows role coverage per account.
19. **11 accounts have no active decision maker** (Sundaram's only decision maker is inactive). Show a banner with a "Show only these" filter.
20. **Clicking the name does nothing;** only the row opens a mostly empty page. **Open a preview panel** with Email / Log call / Log meeting, details, initiatives at the account and interaction history. Keep "Open full profile" for the full page.
21. **The contact page doesn't list the initiatives the person is involved in.** It should.
22. **Data quality:**
    - "CFO · IT" and "Chief Risk Officer · IT". Make Department a fixed list of chips (IT, Business, Finance, Procurement, Operations, Other) and warn when the title and department don't fit.
    - Emails at Al Noor use "@al.example" (cut-off domain).
    - Amit Verma is a CIO marked Commercial Contact; Pooja Agarwal, Procurement Manager, is marked Technical Evaluator.

### Add / edit drawer
23. **Account comes first,** pre-filled when opened from an account or initiative, and the drawer shows who already exists there.
24. **Email:** check uniqueness inline and warn when the domain doesn't match the account's website.
25. **Account-level role:** cards with a one-line meaning each, showing who already holds that role.
26. **Phone fields:** show the dialling code from the account's region.
27. **Two save buttons:** "Save & add another" and "Add contact".
28. **Edit mode:** an Active checkbox with "untick when they leave; history stays".

## Customer orders (`/orders`)

29. **3 draft orders are waiting for a PO** ($664.6K not yet counted in customer value). They sit in the list among other orders. **Show them in a highlighted strip at the top** with days waiting (Al Noor: 96 days since won).
30. **Order value differs from the won value** with no reason:
    - Gulf ERP: SAR 890.2K vs 937.0K.
    - Oman: OMR 43.7K vs 46.0K.
    - Al Noor: AED 628.0K vs 661.0K.
    - Riyadh: SAR 2.32M vs 2.44M.

    Most are about −5%, and the drafts were created that way automatically. **Show a "vs won value" column.** When confirming an order whose value differs, **require a reason.**
31. **ORD-2026-0014 has an order date of 6 Nov 2026, which is in the future.** Warn on entry.
32. **Historical orders are mixed in with current ones.** Move them to a collapsible "Historical orders" section, and make "Register historical order" the only manual-create path. Current orders come from Closed Won.
33. **"Register order" sits below the filters,** unlike every other page. Put it in the header.
34. **Add an Owner column and a totals row.**
35. **Order drawer:**
    - Show progress Draft → Open → Completed and the won value vs order value.
    - Keep one main action, Confirm order, disabled until the PO reference, the order date and any variance reason are filled.
    - "Cancel order…" becomes a red text button with a confirmation dialog.
    - Today the drawer shows Confirm and Cancel in the body plus Save and Close in the footer.

## Related fix in the initiative design

36. **Contacts are real data.** In `design-ideas/redesign-2026-11/InitiativeDetail.dc.html`, the Contacts tab uses made-up people. The real Gulf National Bank contacts are Hassan Al-Farsi (CFO, Decision Maker) and Layla Nasser (Head of Digital, Technical Evaluator).
37. **Roles and fields:** account-level roles already exist, and the contact form says initiative roles are set per initiative. Only the sentiment field would be new.
