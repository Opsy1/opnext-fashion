## Firebase Security Rules Setup

This project includes Firebase security rules that need to be deployed to your Firebase project.

### Files
- `firestore.rules` - Firestore database security rules
- `storage.rules` - Firebase Storage security rules

### What the rules do

#### Firestore Rules
1. **Authenticated users** can read products
2. **Admin users only** can create, update, or delete products
3. **Users** can read their own orders; **admins** can read all orders
4. **Authenticated users** can create orders
5. **Admins only** can update/delete orders
6. **Users** can read, create, and update their own user document
7. **Admins only** can delete user documents
8. **Staff** can read locations and their per-location inventory; **admins only** can write them
9. **Admins only** can read stock transfers; transfers are written by Cloud Functions
10. Staff can read their own `staff/{uid}` document to load approval and split permissions

#### Storage Rules
1. **Authenticated users** can read files
2. **Admin users only** can upload/write files (including product images)

### Deployment

#### Option 1: Firebase CLI
```bash
# Install Firebase CLI (if not already installed)
npm install -g firebase-tools

# Login to Firebase
firebase login

# Deploy Firestore rules
firebase deploy --only firestore:rules

# Deploy Storage rules
firebase deploy --only storage:rules
```

#### Option 2: Firebase Console
1. Go to [Firebase Console](https://console.firebase.google.com/)
2. Select your project (lamlastore)
3. Navigate to **Firestore Database** → **Rules** tab
4. Copy contents of `firestore.rules` into the editor
5. Click **Publish**
6. Navigate to **Storage** → **Rules** tab
7. Copy contents of `storage.rules` into the editor
8. Click **Publish**

### Admin User Setup

The current rules recognize the configured admin account `opefayemi1@gmail.com`, matching the account checked by the admin page. To use a different account, update the email in `src/contexts/AuthContext.tsx`, `firestore.rules`, and `storage.rules` together, then deploy the rules.

### Important Notes

- The rules require users to be **authenticated** (logged in) to read data
- Only the configured admin email can write product, order, sales, and payment-setting data
- The admin can read and write sales records and store payment instructions; signed-in customers can read the transfer instructions
- Make sure Firestore and Storage are enabled in your Firebase project
- Test rules in the Firebase Console **Rules Playground** before deploying
- The rules use Firestore v2 syntax and Storage v2 syntax