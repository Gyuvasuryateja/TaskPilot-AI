# Security Spec — TaskPilot AI Firestore Rules

## Data Invariants
1. Every document under `/users/{userId}` and its subcollections belongs exclusively to `{userId}` (`data.ownerId == userId == request.auth.uid`) and requires a verified email token (`request.auth.token.email_verified == true`).
2. PII (`email`) exists only in `/users/{userId}` and is strictly restricted to the owning user (`isVerifiedOwner(userId)`).
3. All document IDs match `^[a-zA-Z0-9_\-]+$` and are at most 128 characters.
4. All strings and arrays have explicit size bounds; no shadow fields are permitted (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).
5. `ownerId` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must match `request.time`.
6. Terminal states (`workRuns` status `completed`/`cancelled`) prevent further updates.
7. List queries require `resource.data.ownerId == request.auth.uid` on the owner's subcollection.

## Dirty Dozen Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. Cross-user task read: User B requests `get /users/userA/tasks/task1`.
2. Cross-user task list: User B queries `list /users/userA/tasks`.
3. Owner spoofing on create: User A creates `/users/userA/tasks/t1` with `{ ownerId: "userB", ... }`.
4. Unverified email write: Authenticated user with `email_verified: false` creates `/users/userA/tasks/t1`.
5. Shadow field injection: User A creates `/users/userA/tasks/t1` with extra key `{ isAdmin: true }`.
6. Invalid document ID poisoning: User A creates `/users/userA/tasks/bad$id!...`.
7. Oversized title DoW attack: User A creates `/users/userA/tasks/t1` with a 500-char `title`.
8. Unbounded array attack: User A creates `/users/userA/tasks/t1` with 50 items in `steps`.
9. Client timestamp forgery: User A creates `/users/userA/tasks/t1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
10. Immutable field mutation: User A updates `/users/userA/tasks/t1` changing `ownerId` or `createdAt`.
11. Value poisoning on update: User A updates `/users/userA/tasks/t1` setting `priority: "urgent_hack"`.
12. Terminal state mutation: User A updates a `workRun` whose existing status is `"completed"`.
