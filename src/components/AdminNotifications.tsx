import React, { useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Bell, CheckCheck, PackageCheck } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../lib/firebase';

interface AdminNotification {
  id: string;
  type?: string;
  title?: string;
  body?: string;
  orderId?: string;
  createdAt?: any;
}

interface AdminNotificationsProps {
  userId: string;
  onViewOrders?: () => void;
}

const readStorageKey = (userId: string) => `admin-notifications-read-${userId}`;

const loadReadIds = (userId: string): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(readStorageKey(userId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
};

const timeAgo = (value: any) => {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days}d ago` : date.toLocaleDateString();
};

export const AdminNotifications: React.FC<AdminNotificationsProps> = ({ userId, onViewOrders }) => {
  const [items, setItems] = useState<AdminNotification[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const primedRef = useRef(false);

  useEffect(() => {
    setReadIds(loadReadIds(userId));
  }, [userId]);

  useEffect(() => {
    const notificationsQuery = query(
      collection(db, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(25),
    );
    return onSnapshot(
      notificationsQuery,
      (snapshot) => {
        const docs = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AdminNotification));
        // Prime against the first real snapshot (not the empty initial render)
        // so notifications already on screen when the page loads never toast.
        if (!primedRef.current) {
          primedRef.current = true;
          docs.forEach((doc) => seenRef.current.add(doc.id));
        }
        setItems(docs);
      },
      (error) => {
        console.error('Failed to load admin notifications:', error);
      },
    );
  }, []);

  useEffect(() => {
    const fresh = items.filter((item) => !seenRef.current.has(item.id) && !readIds.includes(item.id));
    if (fresh.length === 0) return;
    fresh.forEach((item) => seenRef.current.add(item.id));
    if (!open) {
      toast(fresh[0].title || 'New order received', {
        description: fresh[0].body,
        icon: <PackageCheck className="h-4 w-4" />,
      });
    }
  }, [items, open, readIds]);

  useEffect(() => {
    try {
      localStorage.setItem(readStorageKey(userId), JSON.stringify(readIds.slice(-200)));
    } catch {
      // Read state is a convenience only; ignore storage failures.
    }
  }, [readIds, userId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const unread = items.filter((item) => !readIds.includes(item.id)).length;

  const markAllRead = () => setReadIds(items.map((item) => item.id));

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-gray-700 transition-colors hover:bg-gray-100 hover:text-gray-900"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <p className="text-sm font-semibold text-gray-900">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={markAllRead} className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-900">
                <CheckCheck className="h-3.5 w-3.5" />Mark all read
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-500">No notifications yet.</p>
            ) : (
              items.map((item) => {
                const isUnread = !readIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setReadIds((current) => [...current, item.id]);
                      setOpen(false);
                      onViewOrders?.();
                    }}
                    className={`flex w-full gap-3 border-b border-gray-50 px-4 py-3 text-left transition-colors hover:bg-gray-50 ${isUnread ? 'bg-amber-50/40' : ''}`}
                  >
                    <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${isUnread ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}`}>
                      <PackageCheck className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-gray-900">{item.title || 'Update'}</span>
                        {isUnread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-600" />}
                      </span>
                      {item.body && <span className="mt-0.5 block text-xs leading-relaxed text-gray-600">{item.body}</span>}
                      <span className="mt-1 block text-[11px] text-gray-400">{timeAgo(item.createdAt)}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
