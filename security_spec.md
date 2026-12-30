# TASKPAYCOM Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity & PII Isolation**: Clients can only read/update their own `/users/{uid}` and `/users/{uid}/private/profile`. PII (`email`, `phone`, `bankName`, `accountName`, `accountNumber`) is strictly isolated under `/users/{uid}/private/{docId}`.
2. **No Self-Assigned Roles or Balances**: On `/users/{uid}` create, `role == 'client'`, `status == 'active'`, `tier == 'starter'`, and all balances equal `0`.
3. **Reward Integrity**: Clients can only claim rewards for existing `/videoTasks/{taskId}` documents via deterministic `/videoCompletions/{uid}_{taskId}_{watchDate}` IDs, with strictly bounded reward delta (`<= $15` per verified claim) matching `totalEarned` delta.
4. **Conservation of Funds on Withdrawal**: When a client requests a withdrawal, the wallet transfer strictly moves funds from `walletBalance` to `pendingBalance` (`existing.walletBalance - incoming.walletBalance == incoming.pendingBalance - existing.pendingBalance`) with `walletBalance >= 0`. Only Super Admin can mark paid or reject/refund.
5. **Subscription Verification**: Clients create `/payments/{paymentId}` with `status == 'pending'`. Only Super Admin can verify payments and upgrade client `tier`.
6. **Public Review Moderation**: Clients create `/reviews/{reviewId}` with `status == 'pending'`. Public reads only return `status == 'published'`.
7. **Immutable Ledgers**: `/walletTransactions` and `/auditLogs` cannot be modified or deleted by clients. `/auditLogs` is strictly Super Admin-only.
8. **Verified Admin Claim**: Bootstrapped Super Admin (`tderiv35@gmail.com`) strictly requires `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Self-assigning `role: 'admin'` on `/users/{uid}` creation.
2. Injecting `walletBalance: 50000` on `/users/{uid}` creation.
3. Spoofing `email: 'tderiv35@gmail.com'` with `email_verified: false` to list `/withdrawals`.
4. Reading another client's `/users/{otherUid}/private/profile`.
5. Shadow-updating `/users/{uid}` with ghost field `{ isVerified: true }`.
6. Escalating `tier: 'pro'` directly from a client update.
7. Creating `/withdrawals/{id}` with `status: 'paid'`.
8. Writing a document ID longer than 128 characters or containing invalid punctuation.
9. Deleting or editing an existing `/walletTransactions/{txId}` entry.
10. Listing `/withdrawals` or `/tickets` without `where('userId', '==', uid)`.
11. Reading an unpublished `/reviews/{id}` (`status: 'pending'`) while unauthenticated.
12. Creating or tampering with `/auditLogs/{logId}` as a client.
