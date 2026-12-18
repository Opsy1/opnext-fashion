import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail, GoogleAuthProvider, getRedirectResult, signInWithRedirect, updateProfile } from 'firebase/auth';
import { getFirestore, doc, initializeFirestore, setDoc } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const missingFirebaseConfig = Object.entries(firebaseConfig)
  .filter(([, value]) => !value)
  .map(([key]) => key);
if (missingFirebaseConfig.length) {
  throw new Error(`Missing Firebase configuration: ${missingFirebaseConfig.join(', ')}`);
}

const databaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID;

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(
  app,
  {
    experimentalForceLongPolling: true,
  },
  databaseId && databaseId !== '(default)' ? databaseId : '(default)'
);
export const storage = getStorage(
  app,
  import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ? import.meta.env.VITE_FIREBASE_STORAGE_BUCKET : undefined
);

/**
 * Top-level folder used as a namespace for all uploaded files.
 * "demo"  → development / staging  (VITE_STORAGE_PATH_PREFIX=demo)
 * "live"  → production             (VITE_STORAGE_PATH_PREFIX=live)
 * Falls back to "demo" so an unconfigured build never writes into the live folder.
 */
export const storagePathPrefix: string =
  (import.meta.env.VITE_STORAGE_PATH_PREFIX as string | undefined)?.trim() || 'demo';

export const functions = getFunctions(app, 'europe-west1');
export const googleProvider = new GoogleAuthProvider();

export const loginWithEmail = async (email: string, password: string) => {
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email, password);
    return userCredential.user;
  } catch (error) {
    console.error("Error signing in", error);
    throw error;
  }
};

export const signUpWithEmail = async (email: string, password: string, fullName?: string, phoneNumber?: string, businessName?: string) => {
  try {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const user = userCredential.user;

    // Create user document in Firestore with phone number
    await setDoc(doc(db, 'users', user.uid), {
      uid: user.uid,
      email: user.email,
      fullName: fullName || '',
      phoneNumber: phoneNumber || '',
      businessName: businessName || '',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    }, { merge: true });

    return user;
  } catch (error) {
    console.error("Error signing up", error);
    throw error;
  }
};

export const resetPassword = async (email: string) => {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (error) {
    console.error("Error resetting password", error);
    throw error;
  }
};

export const loginWithGoogle = async () => {
  try {
    await signInWithRedirect(auth, googleProvider);
  } catch (error) {
    console.error("Error signing in with Google", error);
    throw error;
  }
};

export const completeGoogleSignIn = async () => {
  const result = await getRedirectResult(auth);
  return result?.user ?? null;
};

export const updateUserProfile = async (fullName: string) => {
  if (!auth.currentUser) return;
  await updateProfile(auth.currentUser, { displayName: fullName });
};

export const logout = async () => {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Error signing out", error);
    throw error;
  }
};
