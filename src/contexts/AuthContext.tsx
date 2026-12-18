import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db, logout } from '../lib/firebase';

export type StaffRole = 'customer' | 'attendant' | 'manager';

export interface UserProfile {
  fullName?: string;
  businessName?: string;
  phoneNumber?: string;
  [key: string]: unknown;
}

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
  canApproveOrders: boolean;
  canSplitOrders: boolean;
  profile: UserProfile | null;
  accountName: string;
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
  const [canApproveOrders, setCanApproveOrders] = useState(false);
  const [canSplitOrders, setCanSplitOrders] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | undefined;
    let unsubscribeStaff: (() => void) | undefined;
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      unsubscribeProfile?.();
      unsubscribeProfile = undefined;
      unsubscribeStaff?.();
      unsubscribeStaff = undefined;

      if (currentUser) {
        const token = await currentUser.getIdTokenResult(true);
        const isOwner = currentUser.email === 'opefayemi1@gmail.com';
        const applyPermissions = (staffData?: Record<string, unknown> | null) => {
          const manager = isOwner || token.claims.manager === true || staffData?.role === 'manager';
          const attendant = !manager && (token.claims.attendant === true || staffData?.role === 'attendant');
          setRole(manager ? 'manager' : attendant ? 'attendant' : 'customer');
          setCanSell(manager || token.claims.canSell === true || staffData?.canSell === true);
          setCanApproveOrders(manager || token.claims.canApproveOrders === true || staffData?.canApproveOrders === true);
          setCanSplitOrders(manager || token.claims.canSplitOrders === true || staffData?.canSplitOrders === true);
        };
        applyPermissions(null);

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

        unsubscribeProfile = onSnapshot(doc(db, 'users', currentUser.uid), (snapshot) => {
          setProfile(snapshot.exists() ? (snapshot.data() as UserProfile) : null);
        }, (error) => {
          console.error("Error loading user profile:", error);
        });
        unsubscribeStaff = onSnapshot(doc(db, 'staff', currentUser.uid), (snapshot) => {
          applyPermissions(snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null);
        }, (error) => {
          console.warn("Could not load staff permissions:", error);
        });
      } else {
        setRole('customer');
        setCanSell(false);
        setCanApproveOrders(false);
        setCanSplitOrders(false);
        setProfile(null);
      }
      setLoading(false);
    });

    return () => {
      unsubscribeProfile?.();
      unsubscribeStaff?.();
      unsubscribe();
    };
  }, []);

  const isManager = user?.email === 'opefayemi1@gmail.com' || role === 'manager';
  const isAttendant = role === 'attendant';
  const accountName = (
    (profile?.fullName as string | undefined)?.trim() ||
    (profile?.businessName as string | undefined)?.trim() ||
    user?.displayName?.trim() ||
    ''
  );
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
    canApproveOrders,
    canSplitOrders,
    profile,
    accountName,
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
