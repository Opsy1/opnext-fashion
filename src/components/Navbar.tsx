import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ShoppingCart, Package, LogIn, LogOut, Settings, Search, Menu, Eye, EyeOff, History, UserRound } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCart } from '../contexts/CartContext';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuGroup,
} from "./ui/dropdown-menu";
import { loginWithEmail, signUpWithEmail, resetPassword, loginWithGoogle, completeGoogleSignIn } from '../lib/firebase';

export const Navbar = () => {
  const { user, logout, canAccessAdmin, accountName } = useAuth();
  const { items, setIsCartOpen } = useCart();
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [isResetMode, setIsResetMode] = useState(false);
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const googleRedirectChecked = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (googleRedirectChecked.current) return;
    googleRedirectChecked.current = true;
    void completeGoogleSignIn()
      .then((user) => {
        if (!user) return;
        toast.success(`Signed in as ${user.displayName || user.email || 'Google user'}`);
        setIsAuthOpen(false);
        setIsResetMode(false);
      })
      .catch((error: any) => {
        toast.error(error?.message || 'Google authentication failed');
      });
  }, []);

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, targetId: string) => {
    if (location.pathname === '/') {
      const element = document.getElementById(targetId);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' });
      }
    }
  };

  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  const handleGoogleAuth = async () => {
    setLoading(true);
    try {
      await loginWithGoogle();
    } catch (error: any) {
      toast.error(error.message || 'Google authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      toast.error('Please enter your email');
      return;
    }

    if (isResetMode) {
      setLoading(true);
      try {
        await resetPassword(email);
        toast.success('Password reset email sent! Check your inbox.');
        setIsResetMode(false);
      } catch (error: any) {
        toast.error(error.message || 'Failed to send reset email');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!password) {
      toast.error('Please enter your password');
      return;
    }

    setLoading(true);
    try {
      if (isSignUp) {
        if (!fullName.trim()) {
          toast.error('Please enter your full name');
          setLoading(false);
          return;
        }
        if (!phoneNumber) {
          toast.error('Please enter your phone number');
          setLoading(false);
          return;
        }
        await signUpWithEmail(email, password, fullName, phoneNumber, businessName);
        toast.success('Successfully signed up!');
      } else {
        await loginWithEmail(email, password);
        toast.success('Successfully logged in!');
      }
      setIsAuthOpen(false);
      setEmail('');
      setPhoneNumber('');
      setFullName('');
      setBusinessName('');
      setPassword('');
      setIsResetMode(false);
    } catch (error: any) {
      toast.error(error.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-white/80 backdrop-blur-md border-b border-gray-100">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-8">
            <Link to="/" className="flex items-center gap-2 font-bold text-xl tracking-tight text-gray-900 group">
              <div className="h-11 w-11 overflow-hidden rounded-xl bg-gray-50 flex items-center justify-center border border-gray-100/50 group-hover:border-gray-200 transition-colors">
                <img 
                  src="https://i.postimg.cc/P5qfGq1R/Lamlad-Logo.png"
                  alt="Logo" 
                  className="h-full w-full object-cover scale-[] object-[center_10%] transform transition-transform group-hover:scale-[2.4]"
                />
              </div>
               Lamlad Store
            </Link>
            <nav className="hidden md:flex items-center gap-6">
              <Link
                to="/"
                className={`text-sm font-medium transition-colors hover:text-black ${location.pathname === '/' ? 'text-black' : 'text-gray-500'}`}
              >
                Home
              </Link>
              <Link
                to="/shop"
                className={`text-sm font-medium transition-colors hover:text-black ${location.pathname === '/shop' ? 'text-black' : 'text-gray-500'}`}
              >
                Shop All
              </Link>
              <Link to="/#about" onClick={(e) => handleNavClick(e, 'about')} className="text-sm font-medium text-gray-500 transition-colors hover:text-black">
                About
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-4">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsCartOpen(true)}
              className="relative text-gray-700 hover:text-black hover:bg-gray-100/50 rounded-full"
            >
              <ShoppingCart className="h-5 w-5" />
              {itemCount > 0 && (
                <Badge
                  className="absolute -top-1 -right-1 h-5 w-5 flex items-center justify-center p-0 text-[10px] rounded-full bg-black text-white border-white border-2"
                >
                  {itemCount}
                </Badge>
              )}
            </Button>

            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="relative flex h-9 w-9 items-center justify-center rounded-full bg-gray-100 hover:bg-gray-200 outline-none transition-colors">
                  <span className="font-semibold text-xs text-gray-700">
                    {(accountName?.charAt(0) || user.email?.charAt(0) || 'U').toUpperCase()}
                  </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-normal" inset={true}>
                      <div className="flex flex-col space-y-1">
                        <p className="text-sm font-medium leading-none text-black">{accountName || 'Your account'}</p>
                        <p className="text-xs leading-none text-gray-500 break-all">{user.email}</p>
                      </div>
                    </DropdownMenuLabel>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate('/profile')} className="cursor-pointer flex items-center w-full">
                    <UserRound className="mr-2 h-4 w-4" />
                    <span>My Profile</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/orders')} className="cursor-pointer flex items-center w-full">
                    <History className="mr-2 h-4 w-4" />
                    <span>My Orders</span>
                  </DropdownMenuItem>
                  {canAccessAdmin && (
                    <>
                      <DropdownMenuItem onClick={() => navigate('/admin')} className="cursor-pointer flex items-center w-full">
                        <Settings className="mr-2 h-4 w-4" />
                        <span>Admin Dashboard</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem onClick={logout} className="cursor-pointer text-red-600 focus:text-red-600">
                    <LogOut className="mr-2 h-4 w-4" />
                    <span>Log out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                <Button
                  variant="ghost"
                  className="hidden md:inline-flex text-sm font-medium text-gray-600 hover:text-black hover:bg-gray-100/50"
                  onClick={() => { setIsSignUp(false); setIsAuthOpen(true); }}
                >
                  Log in
                </Button>
                <Button
                  className="hidden md:inline-flex bg-black text-white hover:bg-gray-800 rounded-full px-5"
                  onClick={() => { setIsSignUp(true); setIsAuthOpen(true); }}
                >
                  Sign up
                </Button>
              </>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="md:hidden text-gray-700 hover:text-black hover:bg-gray-100/50 rounded-full"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              <Menu className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Mobile nav */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-gray-100 bg-white px-4 py-4 space-y-4">
          <nav className="flex flex-col gap-3">
            <Link to="/" className="text-sm font-medium text-gray-700 hover:text-black p-2 bg-gray-50 rounded-lg" onClick={() => setMobileMenuOpen(false)}>Home</Link>
            <Link to="/shop" className="text-sm font-medium text-gray-700 hover:text-black p-2 bg-gray-50 rounded-lg" onClick={() => setMobileMenuOpen(false)}>Shop All</Link>
             <Link to="/#about" className="text-sm font-medium text-gray-700 hover:text-black p-2 bg-gray-50 rounded-lg" onClick={(e) => { handleNavClick(e, 'about'); setMobileMenuOpen(false); }}>About</Link>
            {!user && (
              <div className="flex gap-2 mt-4 pt-4 border-t border-gray-100">
                <Button variant="outline" className="w-full" onClick={() => { setIsSignUp(false); setIsAuthOpen(true); setMobileMenuOpen(false); }}>Log in</Button>
                <Button className="w-full bg-black text-white hover:bg-gray-800" onClick={() => { setIsSignUp(true); setIsAuthOpen(true); setMobileMenuOpen(false); }}>Sign up</Button>
              </div>
            )}
          </nav>
        </div>
      )}

      {/* Global Auth Modal */}
      <Dialog open={isAuthOpen} onOpenChange={setIsAuthOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold tracking-tight text-center mt-2">
              {isResetMode ? 'Reset Password' : isSignUp ? 'Create an Account' : 'Welcome Back'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleAuth} className="space-y-5 py-4">
            <div className="space-y-2">
              <Label htmlFor="email" className="font-semibold text-gray-700">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="bg-gray-50 border-gray-200"
              />
            </div>
            {isSignUp && (
              <div className="space-y-2">
                <Label htmlFor="fullName" className="font-semibold text-gray-700">Full Name</Label>
                <Input
                  id="fullName"
                  type="text"
                  autoComplete="name"
                  placeholder="John Doe"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  className="bg-gray-50 border-gray-200"
                />
              </div>
            )}
            {isSignUp && (
              <div className="space-y-2">
                <Label htmlFor="businessName" className="font-semibold text-gray-700">Business Name <span className="font-normal text-gray-500">(optional)</span></Label>
                <Input
                  id="businessName"
                  type="text"
                  autoComplete="organization"
                  placeholder="Your Business Name"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="bg-gray-50 border-gray-200"
                />
              </div>
            )}
            {isSignUp && (
              <div className="space-y-2">
                <Label htmlFor="phoneNumber" className="font-semibold text-gray-700">Phone Number</Label>
                <Input
                  id="phoneNumber"
                  type="tel"
                  autoComplete="tel"
                  placeholder="+1 (555) 000-0000"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  required
                  className="bg-gray-50 border-gray-200"
                />
              </div>
            )}
            {!isResetMode && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password" className="font-semibold text-gray-700">Password</Label>
                  {!isSignUp && (
                    <button
                      type="button"
                      onClick={() => setIsResetMode(true)}
                      className="text-xs text-black hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="bg-gray-50 border-gray-200 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 focus:outline-none"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" />
                    ) : (
                      <Eye className="h-5 w-5" />
                    )}
                  </button>
                </div>
              </div>
            )}
            <Button type="submit" className="w-full bg-black text-white hover:bg-gray-800" disabled={loading}>
              {loading ? 'Processing...' : (isResetMode ? 'Send Reset Link' : isSignUp ? 'Sign Up' : 'Sign In')}
            </Button>

            {!isResetMode && (
              <>
                <div className="relative my-4">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t border-gray-200" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase font-medium tracking-wide">
                    <span className="bg-white px-3 text-gray-500">Or continue with</span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full border-gray-200 text-gray-700 hover:bg-gray-50"
                  onClick={handleGoogleAuth}
                  disabled={loading}
                >
                  <svg viewBox="0 0 24 24" className="mr-2 h-4 w-4">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                  </svg>
                  Google
                </Button>
              </>
            )}

            <div className="text-center text-sm mt-6 text-gray-500">
              {isResetMode ? (
                <button
                  type="button"
                  onClick={() => setIsResetMode(false)}
                  className="text-black font-semibold hover:underline"
                >
                  Back to Sign In
                </button>
              ) : (
                <>
                  {isSignUp ? "Already have an account? " : "Don't have an account? "}
                  <button
                    type="button"
                    onClick={() => setIsSignUp(!isSignUp)}
                    className="text-black font-semibold hover:underline"
                  >
                    {isSignUp ? 'Sign In' : 'Sign Up'}
                  </button>
                </>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </header>
  );
};
