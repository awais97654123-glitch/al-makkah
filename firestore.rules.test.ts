/**
 * Security Rules Verification Suite (Phase 0 TDD Specification)
 * Verifies that all 12 "Dirty Dozen" payloads against Al Makka Battery Firestore rules
 * are rejected with PERMISSION_DENIED and legitimate owner workflows succeed.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actorUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
  pillar: string;
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Cross-Tenant Read blocked',
    operation: 'get',
    path: '/shops/ownerA/sales/sale_1',
    actorUid: 'ownerB',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 6: PII Isolation & Tenant Boundary',
  },
  {
    id: 'DD-02',
    name: 'Cross-Tenant List blocked',
    operation: 'list',
    path: '/shops/ownerA/inventory',
    actorUid: 'ownerB',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 8: Secure List Queries',
  },
  {
    id: 'DD-03',
    name: 'Unverified Email Write blocked',
    operation: 'create',
    path: '/shops/ownerA',
    actorUid: 'ownerA',
    emailVerified: false,
    payload: { ownerId: 'ownerA', shopName: 'Al Makka Battery' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Verified Users Mandate',
  },
  {
    id: 'DD-04',
    name: 'Identity Spoofing in ownerId blocked',
    operation: 'create',
    path: '/shops/ownerA/sales/sale_spoof',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { ownerId: 'ownerB', receiptNo: 'AMB-1', customerName: 'Ali' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 2: Identity Integrity',
  },
  {
    id: 'DD-05',
    name: 'Shadow Field Injection blocked',
    operation: 'create',
    path: '/shops/ownerA/inventory/item_ghost',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { ownerId: 'ownerA', batteryName: 'AGS 150', isAdmin: true },
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 2: Strict Keys (hasOnly)',
  },
  {
    id: 'DD-06',
    name: 'Oversized String Resource Poisoning blocked',
    operation: 'create',
    path: '/shops/ownerA/inventory/item_big',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { ownerId: 'ownerA', batteryName: 'A'.repeat(250) },
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 3: Mandatory Size Enforcement',
  },
  {
    id: 'DD-07',
    name: 'Invalid Document ID Poisoning blocked',
    operation: 'create',
    path: '/shops/ownerA/inventory/bad id with spaces!!!',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { ownerId: 'ownerA', batteryName: 'Osaka 100' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 3: Path Variable Hardening',
  },
  {
    id: 'DD-08',
    name: 'Client Backdated Timestamp Forgery blocked',
    operation: 'create',
    path: '/shops/ownerA/tehzabSales/tz_1',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { ownerId: 'ownerA', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Temporal Integrity (request.time)',
  },
  {
    id: 'DD-09',
    name: 'Immutable createdAt / ownerId Mutation blocked',
    operation: 'update',
    path: '/shops/ownerA/inventory/item_1',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { ownerId: 'ownerB' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Immortal Field Rule',
  },
  {
    id: 'DD-10',
    name: 'Terminal State Locking on Delivered Charging Ticket blocked',
    operation: 'update',
    path: '/shops/ownerA/charging/chg_delivered',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { status: 'charging' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Terminal State Locking',
  },
  {
    id: 'DD-11',
    name: 'Value Poisoning with Negative Amount blocked',
    operation: 'update',
    path: '/shops/ownerA/charging/chg_active',
    actorUid: 'ownerA',
    emailVerified: true,
    payload: { amount: -999 },
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 2: Anti-Update-Gap Validation',
  },
  {
    id: 'DD-12',
    name: 'Orphaned Subcollection Write Without Parent Shop blocked',
    operation: 'create',
    path: '/shops/ghostShop/sales/sale_orphan',
    actorUid: 'ghostShop',
    emailVerified: true,
    payload: { ownerId: 'ghostShop', receiptNo: 'AMB-99' },
    expected: 'PERMISSION_DENIED',
    pillar: 'Pillar 1: Master Gate Relational Sync',
  },
];
