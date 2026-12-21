# Trial feature: Admin assigns a lawyer to a user

**Status:** trial, built locally for review. Not deployed.
**Git branch:** `feature/admin-assign-lawyer`
**Search tag:** every edit to an existing file is marked with the comment `[assign-lawyer]`.

## What it does

An admin can now give a registered user (client) to a lawyer from **Admin → Users**.

1. Each user row has a blue **Assign** button next to **Wallet** and **Login**.
2. In the dialog, the admin chooses what the client needs. **Category** is required (e.g. Family Law). **Sub-category** is optional (e.g. Divorce). The admin can also add a **note** for the lawyer.
3. The dialog suggests lawyers, best match first:
   - Only lawyers whose specializations include the category.
   - Points are added for: the sub-category is in their sub-specializations (+4), they practise in the client's city (+3), they are verified (+2).
   - Ties are broken by online-now first, then by years of experience.
   - By default only **approved (published)** lawyers are shown. A checkbox also shows pending lawyers.
   - A search box finds any lawyer by name, Justiceland ID, city or phone.
4. The admin clicks **Assign**. The lawyer gets a push notification on the phone app ("New client assigned to you").
5. The Users table gets a new **Lawyer** column showing who the client is assigned to.
6. From the same dialog the admin can **Reassign** a matter to another lawyer, **Close** it (done) or **Cancel** it (withdrawn). Every change is kept in the matter's history.
7. The lawyer sees the client under **Lawyer dashboard → Assigned Clients**. The page shows the name, matter, note, phone (with call and WhatsApp links), email and city. Contact details are hidden once the matter is closed or cancelled.

One client can have several matters, each with a different lawyer.

## Business rules decided for this trial

- **Referral only. No money moves.** Wallets, payments, commission and payouts are not touched.
- Only the **lawyer** is notified. The client is not told. This can be added later.
- The client's name, phone, email and city are **shared with the assigned lawyer**.

## Files

### New files (delete these to remove the feature)
| File | What it is |
|---|---|
| `src/models/LawyerAssignment.js` | New MongoDB collection `lawyerassignments` |
| `src/lib/lawyerAssignments.js` | Matching, assign, reassign, close/cancel, lists |
| `src/app/api/admin/assignments/route.js` | Admin API: list a user's matters, assign/reassign/close/cancel |
| `src/app/api/admin/assignments/lawyers/route.js` | Admin API: suggested lawyers / search |
| `src/components/admin/AssignLawyer.jsx` | The Assign button and dialog |
| `src/app/dashboard/assigned-clients/page.js` | Lawyer's "Assigned Clients" page |
| `docs/ASSIGN_LAWYER_FEATURE.md` | This file |

### Existing files changed (look for `[assign-lawyer]`)
| File | Change |
|---|---|
| `src/components/admin/UsersTable.jsx` | New "Lawyer" column and the Assign button |
| `src/app/admin/users/page.js` | Loads live assignments for the Lawyer column |
| `src/constants/dashboard.js` | "Assigned Clients" item in the lawyer sidebar and its page title |

### Database
- One new collection: `lawyerassignments`. No existing collection or field is changed.
- If the feature is dropped after testing, also drop that collection to remove the test data.

## Not done yet (only if the trial is accepted)
- The lawyer **mobile app** gets the push, but it has no "Assigned Clients" screen. Tapping the push opens the lawyer home screen.
- The lawyer can't mark "contacted" or reply from their side. Only the admin changes the status.
- No notification to the client, and no "Your lawyer" section on the client's account.
- Not linked to Service Orders, Consultations or payments.
- No filter on the Users page for "assigned / not assigned".

## How to remove it
- If it was never merged: `git checkout main` and delete the branch `feature/admin-assign-lawyer`.
- If it was merged: delete the new files above, remove the `[assign-lawyer]` lines from the three changed files, and drop the `lawyerassignments` collection.
