# Sales activities and tasks review

Reviewed on 4 Nov 2026 against the live app (`/activities`, `/tasks`, plus logging from an account) and the `sales-activities-tasks` design file (4 screens). Where a design differs from `CLAUDE.md`, follow `CLAUDE.md`.

## Do separate Activities and Tasks pages make sense?

**Yes, but as a place to review work, not the main place to record it.** People record an activity right after a call or meeting, while they're looking at the initiative or account. The global pages are for:
- **Activities:** a manager seeing what the team did, and anyone checking which accounts have gone quiet.
- **Tasks:** your own to-do list, and a manager chasing overdue follow-ups.

So recording has to be one click from every initiative, account and contact, with the context already filled in. Today it isn't:
- On an account, Log activity sits in the third tab ("Activity timeline"), below the fold.
- The log form makes you choose Account or Initiative again, then pick an activity type from a dropdown.
- **"Related contacts" lists all 25 contacts in the system before an account is chosen.** It should list only the selected account's contacts.

## Activities

1. **Every activity has the same note,** "Discussed scope, timelines and next steps." That's seed data, but the design should make notes the main content of each entry.
2. **Titles are "Purpose – Account"** (e.g. "Negotiation – Pacific Health Systems"), which repeats the purpose chip and account. Build the title from type and person instead ("Call with Tan Wei Ming") and keep purpose as a chip.
3. **Types don't fit the people involved:**
   - ACT-2026-0069, 0035 and 0001 are "Internal Meeting" but list a customer contact.
   - Gulf – Customer Portal had a "Negotiation" activity on 15 Jun while the deal is only at Proposal Submission.

   Suggest the purpose from the initiative's stage, and warn when an internal meeting names a customer contact.
4. **An activity is dated before its initiative existed:** ACT-2026-0057 (15 Jul) is linked to Gulf – ERP Upgrade, which was created on 12 Aug. Validate the activity date against the initiative's creation date.
5. **The account's "last interaction" date doesn't match its activities:**
   - ABC Bank shows 18 Sep, but has an activity on 2 Nov.
   - Pacific shows 13 Oct, but has an activity on 2 Nov.
   - Kaveri shows 3 Oct, but has an activity on 2 Nov.

   Calculate last interaction from activities so it can't go stale.
6. **The list is a flat, paged register** with a delete icon on every row. **Group it by week** (This week / Last week / month), use type icons, and show account, initiative and follow-up task as links. Move delete into the edit drawer behind a confirmation.
7. **Two unlabelled date fields wrap onto a second filter row.** Replace them with a Period dropdown (This week, This month, This quarter, Custom range).
8. **Add Mine / My teams / Everyone** and a short summary row:
   - This week: 3 activities.
   - Last 30 days: 14 activities across 11 accounts.
   - Accounts with no activity in 30 days: 6.
   - Follow-ups created: 5.
9. **Add a quick composer at the top of the page** (type, account or initiative, what happened, Log), so the global page can still record something.

### Log activity drawer (opened from a record)
10. **Context:** locked to the record it was opened from, with a "Change" link. No Account / Initiative choice to make.
11. **Activity type:** large buttons for the 7 types instead of a dropdown.
12. **When:** Today / Yesterday / Pick date, plus a time. The time defaults to now.
13. **Who was there:** chips with the account's contacts only, plus "+ New contact".
14. **Purpose:** chips, pre-selected from the initiative's stage.
15. **Notes, then an automatic subject** that can be edited.
16. **Update the initiative's next step and follow-up date** from the same drawer. This fixes the "No next step" problem on the list.
17. **Follow-up task inline:** the common task titles as quick picks, an assignee, and due presets.

## Tasks

18. **"Assigned to me" is the default even for people with no tasks.** For you (Administrator) it shows "No tasks" while 11 are overdue. **Choose the default view by role:** My open tasks for salespeople, Team overdue for managers, oversight roles and anyone with no tasks.
19. **The four counter tiles aren't clickable** and repeat the filter chips below them. Make the tiles the view switch and drop the chips.
20. **The list is sorted by due date only,** with "Overdue" as a second label. **Group it** into Overdue / Today / Later this week / Completed and cancelled (hidden by default), and say how overdue each task is ("5 days overdue").
21. **Add a tick-box to complete a task in the list,** and a quick-add row (title, due, assignee).
22. **"Related to" shows the account or initiative and "from ACT-…".** Make both links.
23. **Two unlabelled date fields:** same fix as point 7.

### Task drawer
24. **Context chip** from the record it was opened from.
25. **Quick-pick templates** for the titles your team actually uses (Prepare commercial proposal, Credit check, Contract redlines, Solution architecture review, Send meeting minutes, Update BoQ, Arrange reference call).
26. **Suggest who usually does each task.** Your data shows a clear pattern: Credit check → Neha Gupta, Contract redlines → Lakshmi Pillai, Solution architecture review → John Mathew, Prepare commercial proposal → Ravi Shankar.
27. **Due presets:** Tomorrow / In 3 days / Next week / Pick a date.
28. **Edit mode:** status as segmented buttons. Ask for an outcome when a task is completed and a reason when it's cancelled.
29. **Merge "Description" and "Remarks"** into one optional "Details" field.

## Where "Log activity" and "Add task" should appear

| Place | Entry point |
|---|---|
| Initiative detail | Activities tab with a Log activity split button, plus the Next steps card in the right column |
| Account detail | Log activity split button in the header, plus a "Record something now" card in the right column (see the `customers` design) |
| Contact preview | Email / Log call / Log meeting buttons (see the `customers` design) |
| Accounts list | Log activity quick action on every row |
| Activities page | Quick composer at the top |
| Tasks page | Quick-add row |

All of these open the same drawer, filled in for wherever it was opened from.

## Related fix in the initiative design

30. **`InitiativeDetail.dc.html` uses made-up activities.** The real ones for Gulf National Bank are:

    | Date | Type | Purpose | Initiative | Contact | Follow-up |
    |---|---|---|---|---|---|
    | 29 Aug | Phone Call | Discovery | ERP Upgrade | Layla Nasser | |
    | 15 Jul | Virtual Meeting | Solution Presentation | ERP Upgrade | Layla Nasser | |
    | 15 Jun | Messaging | Negotiation | Customer Portal | Layla Nasser | 1 task |
