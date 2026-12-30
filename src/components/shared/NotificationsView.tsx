import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { Bell, Check, Send, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import { formatDateTime, makeId } from '../../lib/format';
import type { NotificationItem, NotificationTarget } from '../../types';

interface NotificationsViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  canBroadcast?: boolean;
}

export function NotificationsView({ onToast, canBroadcast = false }: NotificationsViewProps) {
  const { firebaseUser, role, isSuperAdmin } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetRole, setTargetRole] = useState<NotificationTarget>('all');
  const [targetUserId, setTargetUserId] = useState('');
  const [category, setCategory] = useState<NotificationItem['category']>('system');
  const [sending, setSending] = useState(false);

  const uid = firebaseUser?.uid;

  const loadNotifications = async () => {
    if (!uid) return;
    setLoading(true);
    try {
      if (isSuperAdmin) {
        const snap = await getDocs(
          query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(100)),
        );
        setItems(snap.docs.map((d) => d.data() as NotificationItem));
      } else {
        const [directSnap, allSnap, roleSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'notifications'),
              where('userId', '==', uid),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'notifications'),
              where('targetRole', '==', 'all'),
              limit(30),
            ),
          ),
          getDocs(
            query(
              collection(db, 'notifications'),
              where('targetRole', '==', role),
              limit(30),
            ),
          ),
        ]);
        const merged = new Map<string, NotificationItem>();
        [...directSnap.docs, ...allSnap.docs, ...roleSnap.docs].forEach((d) => {
          const item = d.data() as NotificationItem;
          merged.set(item.id, item);
        });
        const sorted = Array.from(merged.values()).sort(
          (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0),
        );
        setItems(sorted);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'notifications');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadNotifications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, role, isSuperAdmin]);

  const sendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (targetRole === 'user' && !targetUserId.trim()) {
      onToast('error', 'Enter the recipient Firebase UID for direct user notifications.');
      return;
    }
    setSending(true);
    const id = makeId('ntf');
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'notifications', id), {
        id,
        userId: targetRole === 'user' ? targetUserId.trim().slice(0, 128) : '',
        targetRole,
        title: title.trim().slice(0, 120),
        message: message.trim().slice(0, 500),
        category,
        read: false,
        createdBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        createdAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: 'NOTIFICATION_SENT',
        targetType: 'notification',
        targetId: id,
        summary: `Sent ${category} notice "${title.trim()}" to ${targetRole === 'user' ? targetUserId.trim() : targetRole}.`,
      });
      await batch.commit();
      setTitle('');
      setMessage('');
      setTargetUserId('');
      onToast('success', 'Notification published.');
      await loadNotifications();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `notifications/${id}`);
    } finally {
      setSending(false);
    }
  };

  const markRead = async (item: NotificationItem) => {
    if (!uid || (item.userId !== uid && !isSuperAdmin)) return;
    try {
      await updateDoc(doc(db, 'notifications', item.id), { read: true });
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${item.id}`);
    }
  };

  const removeItem = async (item: NotificationItem) => {
    if (!isSuperAdmin) return;
    try {
      await deleteDoc(doc(db, 'notifications', item.id));
      setItems((prev) => prev.filter((n) => n.id !== item.id));
      onToast('success', 'Notification deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notifications/${item.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Notifications Center</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Account alerts, operational updates, and department notices delivered in real time.
        </p>
      </div>

      {canBroadcast && (
        <form onSubmit={sendNotification} className="glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 text-[#38BDF8] flex items-center justify-center">
              <Send className="w-4 h-4" />
            </div>
            <div>
              <h2 className="tp-card-title text-[#F8FAFC]">Dispatch Notification</h2>
              <p className="text-xs text-[#94A3B8]">Send an announcement to a role group or an individual user UID.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Notice title"
              className="tp-input md:col-span-2"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as NotificationItem['category'])}
              className="tp-input"
            >
              <option value="system">System</option>
              <option value="finance">Finance</option>
              <option value="task">Video Task</option>
              <option value="support">Support</option>
              <option value="security">Security</option>
            </select>
            <select
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value as NotificationTarget)}
              className="tp-input"
            >
              <option value="all">All Users</option>
              <option value="client">Clients Only</option>
              <option value="staff">Staff Only</option>
              <option value="admin">Admins Only</option>
              <option value="user">Specific User UID</option>
            </select>
            {targetRole === 'user' && (
              <input
                required
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                placeholder="Recipient Firebase UID"
                className="tp-input md:col-span-2"
              />
            )}
          </div>

          <textarea
            required
            rows={2}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write a clear message..."
            className="tp-input"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={sending}
              className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 cursor-pointer"
            >
              {sending ? 'Sending...' : 'Send Notification'}
            </button>
          </div>
        </form>
      )}

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="tp-card-title text-[#F8FAFC]">Inbox ({items.length})</h2>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 bg-white/[0.05] rounded-xl animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[#94A3B8] mx-auto mb-3 flex items-center justify-center">
              <Bell className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#F8FAFC]">No notifications yet</p>
            <p className="text-xs text-[#94A3B8] mt-1">
              Updates regarding payouts, tasks, support replies, or security will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {items.map((item) => (
              <div key={item.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-white/[0.02]">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className={`text-sm font-semibold ${item.read ? 'text-[#CBD5E1]' : 'text-[#F8FAFC]'}`}>
                      {item.title}
                    </h3>
                    <span className="text-[11px] font-medium capitalize text-[#38BDF8]">
                      {item.category}
                    </span>
                    <span className="text-[11px] text-[#64748B]">
                      · {item.targetRole === 'user' ? 'Direct' : `Role: ${item.targetRole}`}
                    </span>
                  </div>
                  <p className="text-xs text-[#CBD5E1]/80 leading-relaxed">{item.message}</p>
                  <p className="text-[11px] text-[#64748B] tabular-nums">
                    {formatDateTime(item.createdAt)} · From {item.createdBy}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!item.read && (item.userId === uid || isSuperAdmin) && (
                    <button
                      type="button"
                      onClick={() => markRead(item)}
                      className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#00D98B] rounded-lg cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Read
                    </button>
                  )}
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => removeItem(item)}
                      aria-label={`Delete notification ${item.title}`}
                      className="p-1.5 text-[#94A3B8] hover:text-rose-300 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
