import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db, logout } from '../lib/firebase';

export type StaffRole = 'customer' | 'attendant' | 'manager';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  logout: () => Promise<void>;
  role: StaffRole;
  isManager: boolean;
  isAttendant: boolean;
  canAccessAdmin: boolean;
  isAdmin: boolean;
  canSell: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: React.ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }: AuthProviderProps) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<StaffRole>('customer');
  const [canSell, setCanSell] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);

      if (currentUser) {
        const token = await currentUser.getIdTokenResult(true);
        const storedRole = token.claims.manager === true
          ? 'manager'
          : token.claims.attendant === true
            ? 'attendant'
            : undefined;
        setRole(currentUser.email === 'opefayemi1@gmail.com'
          ? 'manager'
          : (storedRole === 'manager' || storedRole === 'attendant' ? storedRole : 'customer'));
        setCanSell(currentUser.email === 'opefayemi1@gmail.com' || token.claims.canSell === true);
        try {
          const userRef = doc(db, 'users', currentUser.uid);
          await setDoc(userRef, {
            uid: currentUser.uid,
            email: currentUser.email,
            displayName: currentUser.displayName || '',
            photoURL: currentUser.photoURL || '',
            lastLoginAt: new Date().toISOString(),
          }, { merge: true });
        } catch (error) {
          console.error("Error saving user data to Firestore:", error);
        }
      } else {
        setRole('customer');
        setCanSell(false);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const isManager = user?.email === 'opefayemi1@gmail.com' || role === 'manager';
  const isAttendant = role === 'attendant';
  const value = {
    user,
    loading,
    logout,
    role,
    isManager,
    isAttendant,
    canAccessAdmin: isManager || isAttendant,
    isAdmin: isManager,
    canSell,
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
