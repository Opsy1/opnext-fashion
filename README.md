
# Demo and production Firebase deployments

The same source code, Firestore rules, Storage rules, and Cloud Functions serve
both a demo and a production site from a single Firebase project
(`lamlastore`). The two hosting sites in `.firebaserc` are:

- production — `lamlastore` → `https://lamlastore.web.app`
- demo — `demolamladstore` → `https://demolamladstore.web.app`

The sites stay isolated by routing each to its own Firestore database and
storage namespace:

- Production `.env.production` uses the `(default)` Firestore database and the
  `live/` storage prefix.
- Demo `.env.demo` uses the `demo` Firestore database and the `demo/` storage
  prefix.

Cloud Functions look at the request origin to pick the matching database, so a
call from the demo site writes to the demo database and vice versa.

Deploy the demo with `npm run deploy:demo` and production with
`npm run deploy:production`. Each builds with its own env file, then deploys
hosting, Firestore rules, and Storage rules to the matching site.

Cloud Functions are shared and deployed once with `firebase deploy --only
functions --project lamlastore`. On Windows the function discovery step can
time out; if it does, retry with `FUNCTIONS_DISCOVERY_TIMEOUT=30` set.

`.env.production` is intentionally local and ignored by Git (copy
`.env.production.example` to create it).

## Store locations

Inventory quantities are stored per location under
`locations/{locationId}/inventory/{productId}`. Prices, costs, and storefront
availability remain business-wide. After deploying the updated functions and
rules, open **Admin → Locations & Transfers**, add any extra locations, then
click **Move existing stock to Main Store** once in each database (production
and demo). This creates the default Main Store and transfers existing SKU stock
into it.

After migration, use product edits, purchases, and **Stock transfer** to move or
receive stock. POS sales deduct from the selected selling location, while order
approvals can split fulfillment across locations for staff with split access.
Approval and split permissions are read from `staff/{uid}` and custom claims.

