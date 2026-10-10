
# Demo and production Firebase deployments

The same source code, Firestore rules, Storage rules, and Cloud Functions serve
both a demo and a production site from a single Firebase project
(`opnext-fashion`). The two hosting sites in `.firebaserc` are:

- production — `opnext-fashion` → `https://opnext-fashion.web.app`
- demo — `opnext-fashion-demo` → `https://opnext-fashion-demo.web.app`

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
functions --project opnext-fashion`. On Windows the function discovery step can
time out; if it does, retry with `FUNCTIONS_DISCOVERY_TIMEOUT=30` set.

`.env.production` is intentionally local and ignored by Git (copy
`.env.production.example` to create it).

