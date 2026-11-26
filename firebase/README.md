# Shop on Firebase (Spark plan)

Static pages (`/shop`, `/account`, `/shop-admin`) talk straight to Firebase Auth and Cloud Firestore through the
JS SDK pinned in `js/shop.js` (12.19.0). There is no server, so `firestore.rules` is the security boundary.
The data model is documented at the top of `firestore.rules`.

## Console setup (once)

1. **Authentication → Sign-in method**: enable **Google** and **Email/Password**.
2. **Authentication → Settings → Authorized domains**: add `makewithus.in` (and `www.makewithus.in` if used).
   `localhost` is there by default; keep it for local testing.
3. **Firestore Database → Create database**: choose **production mode** and a region (e.g. `asia-south1`).
4. Deploy rules and indexes from the repo root:
   ```sh
   npx firebase-tools@15.34.2 login
   npx firebase-tools@15.34.2 deploy --only firestore:rules,firestore:indexes --project shop-f26a7
   ```
5. Sign in once on `/account` with the owner account, copy its UID from **Authentication → Users**, then in
   **Firestore → Start collection** create `admins/{that UID}` with no fields. (Add more admins the same way.)
6. Open `/shop-admin`, fill in **Payment settings** (this creates `settings/shop`), then add products.

## How a sale works

1. The buyer clicks **Buy**, signs in, confirms → `orders/{uid}_{productId}` is created with status `pending`.
2. They see the UPI / bank details from `settings/shop` and pay outside the site, quoting the reference.
3. You check the payment, then click **Mark paid** (or **Reject**) in `/shop-admin → Orders`.
4. The buyer now sees **Owned → Download** on `/shop` and the link on `/account`.

## Rules tests

Needs Node 20+ and **Java 21+** (the Firestore emulator refuses older Java).

```sh
cd firebase
npm install
npm test
```

## Adding Razorpay later

Razorpay's payment signature must be verified with the key secret, which can never ship to the browser.
That needs a server: either upgrade to **Blaze** and add a Cloud Function, or run an external serverless
endpoint (Vercel / Cloudflare Workers) with a Firebase service account. That server verifies the signature and
updates the order (`status: "paid"`, `provider: "razorpay"`, `providerPaymentId`, `providerOrderId`).
The order fields already exist and are `null` today, so no migration is needed.

## Known limits

- **A paid buyer can share the download link.** Drive / Dropbox links are not per-user. Rotate the link in
  `/shop-admin` if one leaks (existing buyers see the new link automatically).
- **Payment approval is manual.** Nothing unlocks until an admin marks the order paid.
- **One order per buyer per product.** A rejected order blocks buying that product again until an admin
  deletes it (`/shop-admin → Orders → Rejected → Delete`).
- **Price changes don't touch existing orders**; buyers who loaded the old price must refresh before ordering.
- Anyone can create a pending order for an active product (they just never get the file without paying).
- `/shop-admin` hides itself from non-admins only cosmetically; all enforcement is in `firestore.rules`.
