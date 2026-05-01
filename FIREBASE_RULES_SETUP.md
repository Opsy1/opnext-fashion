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
6. **Users** can read/update their own user document
7. **Admins only** can create/delete user documents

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
2. Select your project (opnext-fashion)
3. Navigate to **Firestore Database** → **Rules** tab
4. Copy contents of `firestore.rules` into the editor
5. Click **Publish**
6. Navigate to **Storage** → **Rules** tab
7. Copy contents of `storage.rules` into the editor
8. Click **Publish**

### Admin User Setup

For the security rules to work, admin users need the `admin: true` custom claim set on their auth token.

#### Using Firebase CLI:
```bash
firebase auth:grant-custom-claims <user-email> --admin
```

#### Using Firebase Console:
1. Go to **Authentication** → **Users**
2. Find the admin user
3. Click the pencil (edit) icon
4. Scroll to **Custom claims** → **Add claim**
5. Key: `admin`
6. Value: `true`
7. Click **Save**

### Important Notes

- The rules require users to be **authenticated** (logged in) to read data
- Only users with `admin: true` custom claim can write data
- Make sure Firestore and Storage are enabled in your Firebase project
- Test rules in the Firebase Console **Rules Playground** before deploying
- The rules use Firestore v2 syntax and Storage v2 syntax