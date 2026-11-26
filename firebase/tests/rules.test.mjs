// Firestore rules tests. Run from firebase/: npm install && npm test (needs Java 21+ for the emulator).
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, serverTimestamp } from 'firebase/firestore';

let env;
const db = uid => uid
    ? env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore()
    : env.unauthenticatedContext().firestore();

const KIT = { title: 'Kit', type: 'Figma file', desc: '', price: 249900, currency: 'INR', image: '', active: true, sort: 0 };
const OLD = { ...KIT, title: 'Old', price: 9900, active: false };

const order = (uid, pid = 'p1', over = {}) => ({
    uid, email: `${uid}@example.com`, productId: pid, title: 'Kit', amount: 249900, currency: 'INR',
    status: 'pending', provider: null, providerPaymentId: null, providerOrderId: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
});
const place = (uid, over = {}, pid = 'p1', id = `${uid}_${pid}`) => setDoc(doc(db(uid), 'orders', id), order(uid, pid, over));
const seedOrder = (uid, status, pid = 'p1') => env.withSecurityRulesDisabled(ctx =>
    setDoc(doc(ctx.firestore(), 'orders', `${uid}_${pid}`), { ...order(uid, pid), status, createdAt: new Date(), updatedAt: new Date() }));

before(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-shop',
        firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
    });
});
after(() => env.cleanup());
beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
        const f = ctx.firestore();
        await setDoc(doc(f, 'admins/admin'), {});
        await setDoc(doc(f, 'products/p1'), KIT);
        await setDoc(doc(f, 'products/p2'), OLD);
        await setDoc(doc(f, 'products/p1/private/delivery'), { url: 'https://example.com/kit.zip', notes: '' });
        await setDoc(doc(f, 'settings/shop'), { upiId: 'shop@upi', bankDetails: '', instructions: '' });
    });
});

// Products
test('anyone reads an active product and lists active products', async () => {
    await assertSucceeds(getDoc(doc(db(), 'products/p1')));
    await assertSucceeds(getDocs(query(collection(db(), 'products'), where('active', '==', true))));
});
test('non-admins cannot read inactive products or list all products', async () => {
    await assertFails(getDoc(doc(db('alice'), 'products/p2')));
    await assertFails(getDocs(collection(db('alice'), 'products')));
});
test('ATTACK: a non-admin writes a product', async () => {
    await assertFails(setDoc(doc(db('alice'), 'products/p3'), KIT));
    await assertFails(updateDoc(doc(db('alice'), 'products/p1'), { price: 1 }));
    await assertFails(setDoc(doc(db(), 'products/p3'), KIT));
});
test('admin reads and writes all products', async () => {
    await assertSucceeds(getDocs(collection(db('admin'), 'products')));
    await assertSucceeds(setDoc(doc(db('admin'), 'products/p3'), KIT));
    await assertSucceeds(setDoc(doc(db('admin'), 'products/p3/private/delivery'), { url: 'https://x.test', notes: '' }));
});

// Order creation
test('a user places a valid pending order', async () => {
    await assertSucceeds(place('alice'));
});
test('ATTACK: a user creates an order with status "paid"', async () => {
    await assertFails(place('alice', { status: 'paid' }));
});
test('ATTACK: a user creates an order with a lower amount', async () => {
    await assertFails(place('alice', { amount: 100 }));
});
test('ATTACK: a user orders an inactive product', async () => {
    await assertFails(place('alice', { title: 'Old', amount: 9900 }, 'p2'));
});
test('ATTACK: a user sets mismatched title, currency, provider or extra/missing fields', async () => {
    await assertFails(place('alice', { title: 'Free' }));
    await assertFails(place('alice', { currency: 'USD' }));
    await assertFails(place('alice', { provider: 'razorpay' }));
    await assertFails(place('alice', { extra: true }));
    const { providerOrderId, ...missing } = order('alice');
    await assertFails(setDoc(doc(db('alice'), 'orders/alice_p1'), missing));
});
test('ATTACK: a user forges uid, email, doc ID or timestamps', async () => {
    await assertFails(place('alice', {}, 'p1', 'bob_p1'));
    await assertFails(place('alice', { uid: 'bob' }));
    await assertFails(place('alice', { email: 'bob@example.com' }));
    await assertFails(place('alice', { createdAt: new Date(0) }));
    await assertFails(place('alice', { productId: 'nope' }));
    await assertFails(setDoc(doc(db(), 'orders/x_p1'), order('x')));
});

// Order reads and changes
test('a user reads their own orders but not another user\'s', async () => {
    await seedOrder('alice', 'pending');
    await seedOrder('bob', 'pending');
    await assertSucceeds(getDoc(doc(db('alice'), 'orders/alice_p1')));
    await assertSucceeds(getDocs(query(collection(db('alice'), 'orders'), where('uid', '==', 'alice'))));
    await assertFails(getDoc(doc(db('alice'), 'orders/bob_p1')));
    await assertFails(getDocs(collection(db('alice'), 'orders')));
});
test('ATTACK: a user updates their own order to "paid", changes the amount or deletes it', async () => {
    await seedOrder('alice', 'pending');
    await assertFails(updateDoc(doc(db('alice'), 'orders/alice_p1'), { status: 'paid' }));
    await assertFails(updateDoc(doc(db('alice'), 'orders/alice_p1'), { amount: 1 }));
    await assertFails(deleteDoc(doc(db('alice'), 'orders/alice_p1')));
    await assertFails(place('alice'));
});
test('admin lists orders by status, marks one paid and deletes one', async () => {
    await seedOrder('alice', 'pending');
    await assertSucceeds(getDocs(query(collection(db('admin'), 'orders'), where('status', '==', 'pending'))));
    await assertSucceeds(updateDoc(doc(db('admin'), 'orders/alice_p1'), { status: 'paid', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(db('admin'), 'orders/alice_p1')));
});

// Delivery
test('ATTACK: a user reads a delivery doc without a paid order', async () => {
    await assertFails(getDoc(doc(db(), 'products/p1/private/delivery')));
    await assertFails(getDoc(doc(db('alice'), 'products/p1/private/delivery')));
    await seedOrder('alice', 'pending');
    await assertFails(getDoc(doc(db('alice'), 'products/p1/private/delivery')));
    await seedOrder('bob', 'paid');
    await assertFails(getDoc(doc(db('alice'), 'products/p1/private/delivery')));
});
test('a paid buyer and an admin read the delivery doc; buyers cannot write it', async () => {
    await seedOrder('alice', 'paid');
    await assertSucceeds(getDoc(doc(db('alice'), 'products/p1/private/delivery')));
    await assertSucceeds(getDoc(doc(db('admin'), 'products/p1/private/delivery')));
    await assertFails(setDoc(doc(db('alice'), 'products/p1/private/delivery'), { url: 'https://evil.test', notes: '' }));
});

// Admins, settings, everything else
test('admins/{uid} is readable only by that user and never client-writable', async () => {
    await assertSucceeds(getDoc(doc(db('admin'), 'admins/admin')));
    await assertSucceeds(getDoc(doc(db('alice'), 'admins/alice')));
    await assertFails(getDoc(doc(db('alice'), 'admins/admin')));
    await assertFails(setDoc(doc(db('alice'), 'admins/alice'), {}));
    await assertFails(setDoc(doc(db('admin'), 'admins/alice'), {}));
});
test('settings/shop is public read, admin write', async () => {
    await assertSucceeds(getDoc(doc(db(), 'settings/shop')));
    await assertFails(setDoc(doc(db('alice'), 'settings/shop'), { upiId: 'evil@upi' }));
    await assertSucceeds(setDoc(doc(db('admin'), 'settings/shop'), { upiId: 'new@upi', bankDetails: '', instructions: '' }));
    await assertFails(setDoc(doc(db('admin'), 'settings/other'), {}));
});
test('everything else is denied', async () => {
    await assertFails(getDoc(doc(db('alice'), 'users/alice')));
    await assertFails(setDoc(doc(db('alice'), 'users/alice'), { a: 1 }));
});
