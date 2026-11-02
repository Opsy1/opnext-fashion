import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db, updateUserProfile } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { Loader2, UserRound, Mail, Lock, Building2, Phone, Save, ArrowLeft, ShieldCheck } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { toast } from 'sonner';

export const Profile = () => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  useEffect(() => {
    window.scrollTo(0, 0);
    if (!user) {
      setLoading(false);
      return;
    }
    let active = true;
    const loadProfile = async () => {
      setLoading(true);
      try {
        const snapshot = await getDoc(doc(db, 'users', user.uid));
        const data = snapshot.exists() ? snapshot.data() : {};
        if (!active) return;
        setFullName((data.fullName as string) || (data.displayName as string) || user.displayName || '');
        setBusinessName((data.businessName as string) || '');
        setPhoneNumber((data.phoneNumber as string) || user.phoneNumber || '');
      } catch (error) {
        console.error('Error loading profile:', error);
        toast.error('We could not load your profile. Please try again.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadProfile();
    return () => {
      active = false;
    };
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      toast.error('Please enter your full name.');
      return;
    }
    setSaving(true);
    try {
      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        email: user.email || '',
        fullName: trimmedName,
        businessName: businessName.trim(),
        phoneNumber: phoneNumber.trim(),
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      if (trimmedName !== (user.displayName || '')) {
        try {
          await updateUserProfile(trimmedName);
        } catch (error) {
          console.error('Could not update auth display name:', error);
        }
      }
      toast.success('Your profile has been updated.');
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.error('We could not save your profile. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    return (
      <div className="flex-1 flex items-center justify-center bg-gray-50/50 min-h-[60vh]">
        <div className="text-center space-y-4">
          <UserRound className="h-12 w-12 text-gray-400 mx-auto" />
          <h2 className="text-2xl font-bold text-gray-900">Sign in to view your profile</h2>
          <p className="text-gray-500">You need to be logged in to view and edit your profile.</p>
        </div>
      </div>
    );
  }

  const initial = (fullName.trim() || user.email || 'U').charAt(0).toUpperCase();
  const isProfileIncomplete = !businessName.trim() || !phoneNumber.trim();

  return (
    <div className="flex-1 bg-[#FAFAFA] min-h-[80vh] py-12">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">My Profile</h1>
            <p className="text-gray-500 mt-2">Manage your personal and business details.</p>
          </div>
          <Link to="/shop">
            <Button variant="outline" className="rounded-full shadow-sm">
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Shop
            </Button>
          </Link>
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-10 w-10 animate-spin text-gray-400" />
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="flex items-center gap-4 border-b border-gray-100 bg-gray-50/50 px-6 py-6">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-black text-2xl font-semibold text-white">
                {initial}
              </div>
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold text-gray-900">{fullName.trim() || 'Your profile'}</p>
                <p className="truncate text-sm text-gray-500">{user.email}</p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 p-6">
              <div className="space-y-2">
                <Label htmlFor="email" className="font-semibold text-gray-700">
                  Email <Lock className="h-3.5 w-3.5 text-gray-400" />
                </Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="email"
                    type="email"
                    value={user.email || ''}
                    disabled
                    readOnly
                    className="bg-gray-100 border-gray-200 pl-9 text-gray-500"
                  />
                </div>
                <p className="text-xs text-gray-500">The email you signed up with cannot be changed.</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="fullName" className="font-semibold text-gray-700">Full Name</Label>
                <div className="relative">
                  <UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="fullName"
                    type="text"
                    autoComplete="name"
                    placeholder="John Doe"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    className="bg-gray-50 border-gray-200 pl-9"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="businessName" className="font-semibold text-gray-700">
                  Business Name <span className="font-normal text-gray-500">(optional)</span>
                </Label>
                <div className="relative">
                  <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="businessName"
                    type="text"
                    autoComplete="organization"
                    placeholder="Your Business Name"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    className="bg-gray-50 border-gray-200 pl-9"
                  />
                </div>
                {!businessName.trim() && (
                  <p className="text-xs text-amber-700">
                    Google sign-in doesn&apos;t provide a business name — add yours to complete your profile.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="phoneNumber" className="font-semibold text-gray-700">
                  Phone Number <span className="font-normal text-gray-500">(optional)</span>
                </Label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="phoneNumber"
                    type="tel"
                    autoComplete="tel"
                    placeholder="+234 800 000 0000"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    className="bg-gray-50 border-gray-200 pl-9"
                  />
                </div>
              </div>

              {isProfileIncomplete && (
                <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                  <p className="text-sm text-amber-900">
                    Your profile is incomplete. Adding your business name and phone number helps us confirm your orders faster.
                  </p>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <Button
                  type="submit"
                  disabled={saving}
                  className="rounded-full bg-black px-6 text-white hover:bg-gray-800"
                >
                  {saving ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  {saving ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
