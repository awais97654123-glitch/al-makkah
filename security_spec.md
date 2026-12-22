# Security Specification — Al Makka Battery POS

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every shop document `/shops/{shopId}` and every subcollection document (`inventory`, `sales`, `charging`, `returns`, `tehzabSales`, `terminalSales`, `warrantyClaims`, `activityLogs`) MUST satisfy `shopId == request.auth.uid` and `ownerId == request.auth.uid`. No authenticated user can ever read, list, create, update, or delete another shop owner's data.
2. **Master Gate Parent Existence**: No subcollection record (`inventory`, `sales`, `charging`, `returns`, `tehzabSales`, `terminalSales`, `warrantyClaims`, `activityLogs`) can be created, updated, or deleted unless the parent `/shops/{shopId}` document exists and its `ownerId == request.auth.uid`.
3. **Verified Identity**: All reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
4. **Terminal State Locking**: Once a `ChargingTicket` transitions to `status == 'delivered'`, or a `BatterySale` transitions to `warrantyStatus` `'claimed'`/`'voided'`, or a `RemoteScannerSession` transitions to `status == 'closed'`, no further mutations are permitted.
5. **Temporal Integrity**: `createdAt` must equal `request.time` on creation and remain immutable forever; `updatedAt` must equal `request.time` on creation and every update.
6. **Strict Schema Enforcement**: Every write rejects unknown ("shadow") fields, enforces exact string length bounds, numeric ranges, enum allowlists, and regex patterns for IDs and dates.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-Tenant Read**: User B attempts `get` on `/shops/{userA}/sales/{saleId}`.
2. **Cross-Tenant List**: User B attempts `list` on `/shops/{userA}/inventory`.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/shops/{uid}`.
4. **Identity Spoofing**: User A creates `/shops/{userA}/sales/sale1` with `ownerId: "userB"`.
5. **Shadow Field Injection**: User A creates `/shops/{userA}/inventory/item1` with an extra field `isAdmin: true`.
6. **Oversized String / Resource Poisoning**: User A submits a 500-character `batteryName` (exceeds `maxLength: 120`).
7. **ID Poisoning**: User A attempts to create a document with an invalid document ID containing spaces or > 128 characters.
8. **Client Timestamp Forgery**: User A creates a sale with a backdated `createdAt` timestamp instead of `serverTimestamp()`.
9. **Immutable Field Tampering**: User A updates an inventory item while attempting to mutate `createdAt` or `ownerId`.
10. **Terminal State Violation**: User A attempts to revert a `ChargingTicket` from `status: "delivered"` back to `status: "charging"`.
11. **Value Poisoning on Allowed Key**: User A updates `amount` on a `ChargingTicket` to a negative number (`-500`) or string (`"free"`).
12. **Orphaned Subcollection Write**: User A attempts to create `/shops/{userA}/sales/sale1` before `/shops/{userA}` parent profile exists.
