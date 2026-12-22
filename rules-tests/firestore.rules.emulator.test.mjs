import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const projectId = 'demo-al-makkah-pos';
const timestamp = new Date('2025-01-01T00:00:00.000Z');
let testEnvironment;

before(async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  testEnvironment = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await setDoc(doc(database, 'shops/ownerA'), {
      ownerId: 'ownerA',
      shopName: 'Test Shop',
      username: 'test-shop',
      email: 'owner@example.test',
      phone: '',
      address: '',
      currency: 'PKR',
      receiptFooter: '',
      defaultTehzabRatePerLiter: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await setDoc(doc(database, 'shops/ownerA/inventory/item1'), {
      ownerId: 'ownerA',
      batteryName: 'Test Battery',
      brand: '',
      capacityAh: '100',
      voltage: '12',
      purchasePrice: 100,
      sellingPrice: 150,
      quantity: 3,
      minStockAlert: 0,
      warrantyDefault: '',
      notes: '',
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  });
});

after(async () => {
  await testEnvironment?.cleanup();
});

test('verified owner can read own shop and query owned inventory', async () => {
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();

  const shop = await assertSucceeds(getDoc(doc(database, 'shops/ownerA')));
  assert.equal(shop.data()?.ownerId, 'ownerA');

  const inventory = await assertSucceeds(
    getDocs(query(
      collection(database, 'shops/ownerA/inventory'),
      where('ownerId', '==', 'ownerA'),
    )),
  );
  assert.equal(inventory.size, 1);
});

test('another account cannot read a shop or its inventory', async () => {
  const database = testEnvironment.authenticatedContext('ownerB', {
    email_verified: true,
  }).firestore();

  await assertFails(getDoc(doc(database, 'shops/ownerA')));
  await assertFails(getDoc(doc(database, 'shops/ownerA/inventory/item1')));
});

test('verified owner can create a valid inventory record with server timestamps', async () => {
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();

  await assertSucceeds(setDoc(doc(database, 'shops/ownerA/inventory/item2'), {
    ownerId: 'ownerA',
    batteryName: 'Second Battery',
    brand: '',
    capacityAh: '80',
    voltage: '12',
    purchasePrice: 80,
    sellingPrice: 120,
    quantity: 1,
    minStockAlert: 0,
    warrantyDefault: '',
    notes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

test('unverified account and extra-field inventory writes are rejected', async () => {
  const unverifiedDatabase = testEnvironment.authenticatedContext('ownerA', {
    email_verified: false,
  }).firestore();

  await assertFails(getDoc(doc(unverifiedDatabase, 'shops/ownerA')));

  const verifiedDatabase = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();

  await assertFails(setDoc(doc(verifiedDatabase, 'shops/ownerA/inventory/item3'), {
    ownerId: 'ownerA',
    batteryName: 'Invalid Battery',
    brand: '',
    capacityAh: '80',
    voltage: '12',
    purchasePrice: 80,
    sellingPrice: 120,
    quantity: 1,
    minStockAlert: 0,
    warrantyDefault: '',
    notes: '',
    isAdmin: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

async function seedRemoteScannerSession(sessionId, claimExpiresAt) {
  const createdAt = Timestamp.fromMillis(Date.now() - 1000);
  const pairTokenHash = 'a'.repeat(64);

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `remoteScanners/${sessionId}`), {
      ownerId: 'ownerA',
      shopName: 'Test Shop',
      pairTokenHash,
      claimDeviceId: '',
      claimProof: '',
      claimExpiresAt: Timestamp.fromMillis(claimExpiresAt),
      status: 'active',
      createdAt,
      updatedAt: createdAt,
    });
  });

  return { pairTokenHash };
}

test('mobile can claim a pairing session once and deliver a scan, without shop-data access', async () => {
  const sessionId = 'rs_pairing_test';
  const firstDeviceId = 'device_123456789012345678901234';
  const secondDeviceId = 'device_987654321098765432109876';
  const { pairTokenHash } = await seedRemoteScannerSession(
    sessionId,
    Date.now() + 5 * 60 * 1000,
  );
  const mobileDatabase = testEnvironment.unauthenticatedContext().firestore();

  await assertSucceeds(updateDoc(doc(mobileDatabase, `remoteScanners/${sessionId}`), {
    claimDeviceId: firstDeviceId,
    claimProof: pairTokenHash,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(mobileDatabase, `remoteScanners/${sessionId}`), {
    claimDeviceId: secondDeviceId,
    claimProof: pairTokenHash,
    updatedAt: serverTimestamp(),
  }));

  await assertSucceeds(setDoc(
    doc(mobileDatabase, `remoteScanners/${sessionId}/scans/ev_test1`),
    {
      ownerId: 'ownerA',
      pairTokenHash,
      claimDeviceId: firstDeviceId,
      eventType: 'scan',
      scanCode: 'test-bill-code',
      deviceLabel: 'Test Phone',
      createdAt: serverTimestamp(),
    },
  ));
  await assertFails(getDoc(doc(mobileDatabase, 'shops/ownerA')));
});

test('expired pairing sessions cannot be claimed', async () => {
  const sessionId = 'rs_expired_test';
  const { pairTokenHash } = await seedRemoteScannerSession(
    sessionId,
    Date.now() - 1000,
  );
  const mobileDatabase = testEnvironment.unauthenticatedContext().firestore();

  await assertFails(updateDoc(doc(mobileDatabase, `remoteScanners/${sessionId}`), {
    claimDeviceId: 'device_123456789012345678901234',
    claimProof: pairTokenHash,
    updatedAt: serverTimestamp(),
  }));
});

async function seedDeliveredChargingTicket(ticketId, { legacy = false } = {}) {
  const createdAt = Timestamp.fromDate(timestamp);
  const batteryOne = {
    id: 'battery_1',
    batteryName: 'Battery One',
    voltage: '12V',
    serialNumber: 'SN-1',
    amount: 150,
  };
  const batteryTwo = {
    id: 'battery_2',
    batteryName: 'Battery Two',
    voltage: '12V',
    serialNumber: 'SN-2',
    amount: 150,
  };
  const ticket = {
    ownerId: 'ownerA',
    receiptNo: `CHG-${ticketId}`,
    dropDate: '2025-01-01',
    customerName: 'Charging Customer',
    mobileNumber: '',
    batteryName: 'Battery One (+1 more)',
    voltage: '2 Batteries',
    amount: 300,
    paymentStatus: 'paid',
    status: 'delivered',
    deliveredDate: '2025-01-02',
    notes: '',
    createdAt,
    updatedAt: createdAt,
    ...(!legacy
      ? {
          batteries: [batteryOne, batteryTwo],
          batteryStates: {
            battery_1: {
              handoverStatus: 'received',
              paymentStatus: 'paid',
              deliveredDate: '2025-01-02',
            },
            battery_2: {
              handoverStatus: 'received',
              paymentStatus: 'paid',
              deliveredDate: '2025-01-02',
            },
          },
        }
      : {}),
  };

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `shops/ownerA/charging/${ticketId}`), ticket);
  });
}

test('owner can undo one received battery and atomically record an audit log', async () => {
  const ticketId = 'chg_multi_undo';
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();
  await seedDeliveredChargingTicket(ticketId);

  const ticketRef = doc(database, `shops/ownerA/charging/${ticketId}`);
  const activityRef = doc(database, 'shops/ownerA/activityLogs/log_undo_multi');
  await assertSucceeds(runTransaction(database, async (transaction) => {
    const snapshot = await transaction.get(ticketRef);
    const current = snapshot.data();
    const nextStates = {
      ...current.batteryStates,
      battery_2: {
        ...current.batteryStates.battery_2,
        handoverStatus: 'pending',
        deliveredDate: '',
      },
    };

    transaction.update(ticketRef, {
      batteryStates: nextStates,
      status: 'ready',
      deliveredDate: '',
      updatedAt: serverTimestamp(),
    });
    transaction.set(activityRef, {
      ownerId: 'ownerA',
      category: 'charging',
      action: 'charging_handover_undo',
      title: 'Charging Battery Marked Unreceived',
      detail: 'Charging Customer · Battery Two · Received -> Pending.',
      refNo: current.receiptNo,
      actorName: 'Owner A',
      actorEmail: 'owner@example.test',
      createdAt: serverTimestamp(),
    });
  }));

  const savedTicket = (await assertSucceeds(getDoc(ticketRef))).data();
  assert.equal(savedTicket.status, 'ready');
  assert.equal(savedTicket.amount, 300);
  assert.equal(savedTicket.paymentStatus, 'paid');
  assert.equal(savedTicket.batteryStates.battery_1.handoverStatus, 'received');
  assert.equal(savedTicket.batteryStates.battery_1.deliveredDate, '2025-01-02');
  assert.equal(savedTicket.batteryStates.battery_2.handoverStatus, 'pending');
  assert.equal(savedTicket.batteryStates.battery_2.paymentStatus, 'paid');
  assert.equal(savedTicket.batteryStates.battery_2.deliveredDate, '');

  const savedActivity = (await assertSucceeds(getDoc(activityRef))).data();
  assert.equal(savedActivity.action, 'charging_handover_undo');
  assert.equal(savedActivity.actorName, 'Owner A');
  assert.equal(savedActivity.actorEmail, 'owner@example.test');
  assert.ok(savedActivity.createdAt.toMillis() > 0);
});

test('a legacy single-battery ticket without batteryStates can be reverted', async () => {
  const ticketId = 'chg_legacy_undo';
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();
  await seedDeliveredChargingTicket(ticketId, { legacy: true });

  const ticketRef = doc(database, `shops/ownerA/charging/${ticketId}`);
  await assertSucceeds(updateDoc(ticketRef, {
    batteryStates: {
      [`${ticketId}-battery-1`]: {
        handoverStatus: 'pending',
        paymentStatus: 'paid',
        deliveredDate: '',
      },
    },
    status: 'ready',
    deliveredDate: '',
    updatedAt: serverTimestamp(),
  }));

  const savedTicket = (await assertSucceeds(getDoc(ticketRef))).data();
  assert.equal(savedTicket.batteryStates[`${ticketId}-battery-1`].handoverStatus, 'pending');
  assert.equal(savedTicket.paymentStatus, 'paid');
  assert.equal(savedTicket.amount, 300);
});

test('reverting a delivered battery cannot change payment or amount', async () => {
  const ticketId = 'chg_protected_undo';
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();
  await seedDeliveredChargingTicket(ticketId);

  const ticketRef = doc(database, `shops/ownerA/charging/${ticketId}`);
  await assertFails(updateDoc(ticketRef, {
    batteryStates: {
      battery_1: {
        handoverStatus: 'pending',
        paymentStatus: 'paid',
        deliveredDate: '',
      },
      battery_2: {
        handoverStatus: 'received',
        paymentStatus: 'paid',
        deliveredDate: '2025-01-02',
      },
    },
    status: 'ready',
    deliveredDate: '',
    amount: 0,
    paymentStatus: 'pending',
    updatedAt: serverTimestamp(),
  }));
});

test('owner can undo combined-bill delivered ticket without pre-existing batteryStates', async () => {
  const ticketId = 'chg_combined_delivered_undo';
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `shops/ownerA/charging/${ticketId}`), {
      ownerId: 'ownerA',
      receiptNo: 'CHG-20250101-9999',
      dropDate: '2025-01-01',
      customerName: 'Combined Customer',
      mobileNumber: '',
      batteryName: 'Two Battery Bill',
      voltage: '12V',
      batteries: [
        { id: 'bat_a', batteryName: 'Battery A', voltage: '12V', serialNumber: '', amount: 200 },
        { id: 'bat_b', batteryName: 'Battery B', voltage: '12V', serialNumber: '', amount: 200 },
      ],
      batteryStates: {
        bat_a: { handoverStatus: 'pending', paymentStatus: 'paid', deliveredDate: '' },
        bat_b: { handoverStatus: 'pending', paymentStatus: 'paid', deliveredDate: '' },
      },
      amount: 400,
      paymentStatus: 'paid',
      status: 'delivered',
      deliveredDate: '2025-01-02',
      notes: '',
      createdAt: Timestamp.fromDate(timestamp),
      updatedAt: Timestamp.fromDate(timestamp),
    });
  });

  const ticketRef = doc(database, `shops/ownerA/charging/${ticketId}`);
  await assertSucceeds(updateDoc(ticketRef, {
    batteryStates: {
      bat_a: { handoverStatus: 'pending', paymentStatus: 'paid', deliveredDate: '' },
      bat_b: { handoverStatus: 'pending', paymentStatus: 'paid', deliveredDate: '' },
    },
    status: 'charging',
    deliveredDate: '',
    updatedAt: serverTimestamp(),
  }));
});

test('owner can create delivered charging ticket directly for backup restore & cloud merge', async () => {
  const ticketId = 'chg_merge_delivered';
  const database = testEnvironment.authenticatedContext('ownerA', {
    email_verified: true,
  }).firestore();

  await assertSucceeds(setDoc(doc(database, `shops/ownerA/charging/${ticketId}`), {
    ownerId: 'ownerA',
    receiptNo: 'CHG-20250101-8888',
    dropDate: '2025-01-01',
    customerName: 'Legacy Customer',
    mobileNumber: '',
    batteryName: 'Osaka 150',
    voltage: '150 Ah',
    amount: 500,
    paymentStatus: 'paid',
    status: 'delivered',
    deliveredDate: '2025-01-03',
    notes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});
