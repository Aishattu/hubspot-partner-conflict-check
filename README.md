# HubSpot Partner Lead Conflict Check

## The problem

Companies that sell through partners get leads from two places: their own AEs and their partners. When a partner submits a lead, nobody checks whether an AE is already talking to that company. That causes the same issues again and again:

- **Two people chase the same account.** The partner and the AE both reach out, and the prospect gets mixed messages.
- **Arguments over credit.** When the deal closes, nobody agrees on who sourced it.
- **Partners lose trust.** Leads get rejected late, or silently ignored, with no clear reason.
- **HubSpot's duplicate check is too narrow.** It only matches exact email or exact domain, so "Acme Inc" and "ACME Incorporated" slip through as two companies.

## The solution

A HubSpot workflow that checks every partner lead the moment it is created, decides who owns it, and routes it automatically. The industry name for this is **deal registration**.

> A partner submits **rachel.moore@marriott.com** from Marriott International.
> Marriott already has an open deal owned by an AE.
> **Result: Conflict Found.** The AE keeps the account, no duplicate deal is created, and Slack explains why.

| Problem | What the workflow does |
|---|---|
| Two people chase the same account | Checks for an open deal or recent activity before anyone acts on the lead |
| Arguments over credit | Records the submitting partner, the decision and the reason on every contact |
| Partners lose trust | Every decision comes with a plain-English reason, and dormant accounts go to the partner instead of being blocked |
| Duplicate check is too narrow | Matches on email domain **and** on a cleaned company name ("Acme Inc" = "ACME Incorporated") |

## The rules

The workflow makes one of two decisions.

| Decision | When | What happens |
|---|---|---|
| **Conflict Found** | The matched company has an **open deal**, or **meaningful activity** in the last 90 days | AE keeps the account. No deal is created. Slack alert with the reason |
| **No Conflict** | No matching company, or the company is owned but inactive | Partner gets credit. A deal is created and an owner is assigned |

**Meaningful activity** means a completed call, a meeting, or an email reply from the prospect. Outgoing emails are ignored on purpose, so a rep cannot "own" an account just by having it in a sequence.

Anything that is not clearly one of the two decisions goes to **Fallback**, and a person is alerted on Slack to review it manually.

## How it works

![Partner Conflict Workflow in HubSpot](docs/workflow.png)

1. **A partner submits a lead.** Each partner has their own form link. A hidden field fills in the **Submitting Partner** automatically from the link, so partners never type their own name.
2. **The workflow starts.** Trigger: contact created, and Lead Source is Partner.
3. **Code 1 checks for a conflict.** It searches HubSpot for a matching company by email domain and by cleaned company name, then checks that company for open deals and meaningful activity in the last 90 days. It returns a status, the matched company, the matched AE and a one-line reason.
4. **Code 2 saves the result.** It writes the status, matched company, matched AE and reason onto the contact, so anyone can see the decision on the record.
5. **The branch routes the lead.**
   - **No Conflict:** rotate to an owner, then create the deal.
   - **Conflict Found:** Slack alert to the AE and partner manager. No deal.
   - **Fallback:** Slack alert asking for manual review.

## Safeguards

| Risk | How it's handled |
|---|---|
| Partner lead steals an active AE account | Open deals and recent calls, meetings and replies always protect the AE |
| Dormant accounts blocked forever | An owner with no deal and no recent activity does not block the partner |
| Sequence emails make an account look active | Only completed calls, meetings and prospect replies count |
| Personal emails break domain matching | Gmail, Outlook, Yahoo and similar domains are skipped, and matching falls back to company name |
| HubSpot API failure or timeout | The check never guesses. The lead goes to Fallback and a person is alerted |
| No record of why a decision was made | Every contact stores the conflict status and a plain-English reason |

## Setup

**HubSpot requirements:** Data Hub Professional or Enterprise (for custom code actions).

**Service key scopes:** read access for contacts, companies, deals, owners, emails, calls and meetings, plus `crm.objects.contacts.write` for Code 2.

**Contact properties to create:**

| Property | Internal name | Type |
|---|---|---|
| Submitting Partner | `submitting_partner` | Dropdown (one option per partner) |
| Conflict Status | `conflict_status` | Dropdown: `Conflict`, `No Conflict`, `Error` |
| Matched Company | `matched_company` | Single-line text |
| Matched AE | `matched_ae` | Single-line text |
| Conflict Reason | `conflict_reason` | Multi-line text |

**Partner links:** add Submitting Partner as a hidden field on the form, then give each partner the form link ending in `?submitting_partner=` plus their option's internal name.

**Custom code inputs:**

| Code | Input name | Value |
|---|---|---|
| Code 1 | `email` | Contact email |
| Code 1 | `company` | Contact company name |
| Code 2 | `conflict_status`, `matched_company`, `matched_ae_name`, `conflict_reason` | Outputs from Code 1 |
| Code 2 | `contact_id` | Contact Record ID |

Both actions use Node.js 24 and a secret named `HUBSPOT_TOKEN`.

## Files

| File | Purpose |
|---|---|
| `code/1_conflict_check.js` | Finds the matching company and decides Conflict or No Conflict |
| `code/2_write_results.js` | Saves the decision and reason onto the contact |
| `docs/workflow.png` | The full workflow in HubSpot |

## Built with

HubSpot Workflows · HubSpot custom code actions (Node.js) · HubSpot CRM API v3/v4 · HubSpot forms · Slack
