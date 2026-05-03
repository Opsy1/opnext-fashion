import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { getFirestore, doc, initializeFirestore, getDoc, setDoc } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

// TODO: Replace this with your actual Firebase configuration
// You can find this in your Firebase Console under Project Settings > General
const firebaseConfig = {
  apiKey: "AIzaSyArZiZe-m75H8GOOPwtc_v9VOBXAneddKU",
  authDomain: "opnext-fashion.firebaseapp.com",
  projectId: "opnext-fashion",
  storageBucket: "opnext-fashion.firebasestorage.app",
  messagingSenderId: "315175239694",
  appId: "1:315175239694:web:772c05f766bb35e239fc5f"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
});
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

async function testConnection() {
  try {
    const docRef = doc(db, 'test', 'connection');
    await getDoc(docRef);
  } catch (error) {
    console.error("Firestore connection error:", error);
    if(error instanceof Error && error.message.includes('the client is offline')) {
      console.error("CRITICAL: You must enable Firestore in the Firebase Console! Go to https://console.firebase.google.com/project/opnext-fashion/firestore and click 'Create Database'.");
    }
  }
}
testConnection();

export const loginWithEmail = async (email: string, password: string) => {
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email, password);
    return userCredential.user;
  } catch (error) {
    console.error("Error signing in", error);
    throw error;
  }
};

export const signUpWithEmail = async (email: string, password: string, phoneNumber?: string) => {
  try {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const user = userCredential.user;
    
    // Create user document in Firestore with phone number
    await setDoc(doc(db, 'users', user.uid), {
      uid: user.uid,
      email: user.email,
      phoneNumber: phoneNumber || '',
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
    const userCredential = await signInWithPopup(auth, googleProvider);
    return userCredential.user;
  } catch (error) {
    console.error("Error signing in with Google", error);
    throw error;
  }
};

export const logout = async () => {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Error signing out", error);
    throw error;
  }
};
