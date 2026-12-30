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
  writeBatch,
} from 'firebase/firestore';
import { Check, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DEPARTMENTS,
  ROLE_LABELS,
  STAFF_PERMISSIONS,
  emailToInviteId,
  type AccountStatus,
  type UserRole,
} from '../../config/brand';
import { attachAuditLog, writeAuditLog } from '../../lib/audit';
import { formatDateTime } from '../../lib/format';
import type { AuthLogItem, RoleInvite, UserProfile } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface TeamManagementProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function TeamManagement({ onToast }: TeamManagementProps) {
  const { firebaseUser } = useAuth();
  const [invites, setInvites] = useState<RoleInvite[]>([]);
  const [accounts, setAccounts] = useState<UserProfile[]>([]);
  const [authLogs, setAuthLogs] = useState<AuthLogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'staff' | 'admin' | 'super_admin'>('staff');
  const [department, setDepartment] = useState<string>(DEPARTMENTS[2]);
  const [position, setPosition] = useState('');
  const [permissions, setPermissions] = useState<string[]>(DEFAULT_ROLE_PERMISSIONS.staff);
  const [submitting, setSubmitting] = useState(false);

  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<UserRole>('client');
  const [editStatus, setEditStatus] = useState<AccountStatus>('active');
  const [editDepartment, setEditDepartment] = useState('');
  const [editPosition, setEditPosition] = useState('');
  const [editPerms, setEditPerms] = useState<string[]>([]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [invSnap, userSnap, logSnap] = await Promise.all([
        getDocs(query(collection(db, 'roleInvites'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'users'), limit(150))),
        getDocs(query(collection(db, 'authLogs'), orderBy('createdAt', 'desc'), limit(100))),
      ]);
      setInvites(invSnap.docs.map((d) => d.data() as RoleInvite));
      setAccounts(userSnap.docs.map((d) => d.data() as UserProfile));
      setAuthLogs(logSnap.docs.map((d) => d.data() as AuthLogItem));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'roleInvites');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const toggleInvitePerm = (id: string) => {
    setPermissions((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const toggleEditPerm = (id: string) => {
    setEditPerms((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const handleRolePreset = (nextRole: 'staff' | 'admin' | 'super_admin') => {
    setRole(nextRole);
    setPermissions(DEFAULT_ROLE_PERMISSIONS[nextRole]);
  };

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      onToast('error', 'Enter a valid email address.');
      return;
    }
    setSubmitting(true);
    const inviteId = emailToInviteId(cleanEmail);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'roleInvites', inviteId), {
        id: inviteId,
        email: cleanEmail.slice(0, 160),
        role,
        department: department.slice(0, 80),
        position: position.trim().slice(0, 80),
        permissions,
        status: 'pending',
        invitedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'ROLE_INVITE_CREATED',
        targetType: 'roleInvite',
        targetId: inviteId,
        summary: `Invited ${cleanEmail} as ${role} in ${department}.`,
      });
      await batch.commit();
      setEmail('');
      setPosition('');
      onToast('success', `Invitation created for ${cleanEmail}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `roleInvites/${inviteId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const revokeInvite = async (inv: RoleInvite) => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'roleInvites', inv.id), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'ROLE_INVITE_REVOKED',
        targetType: 'roleInvite',
        targetId: inv.id,
        summary: `Revoked ${inv.role} invite for ${inv.email}.`,
      });
      await batch.commit();
      onToast('success', `Revoked invite for ${inv.email}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `roleInvites/${inv.id}`);
    }
  };

  const removeInvite = async (inv: RoleInvite) => {
    if (!firebaseUser) return;
    try {
      await deleteDoc(doc(db, 'roleInvites', inv.id));
      await writeAuditLog({
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'ROLE_INVITE_DELETED',
        targetType: 'roleInvite',
        targetId: inv.id,
        summary: `Deleted invite record for ${inv.email}.`,
      });
      onToast('success', 'Invitation removed.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `roleInvites/${inv.id}`);
    }
  };

  const startEdit = (acc: UserProfile) => {
    setEditingUid(acc.uid);
    setEditRole(acc.role);
    setEditStatus(acc.status);
    setEditDepartment(acc.department || '');
    setEditPosition(acc.position || '');
    setEditPerms(acc.permissions || DEFAULT_ROLE_PERMISSIONS[acc.role]);
  };

  const saveAccountUpdate = async (acc: UserProfile) => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', acc.uid), {
        role: editRole,
        status: editStatus,
        department: editDepartment.trim().slice(0, 80),
        position: editPosition.trim().slice(0, 80),
        permissions: editPerms,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'ACCOUNT_ROLE_UPDATED',
        targetType: 'user',
        targetId: acc.uid,
        summary: `Updated ${acc.email || acc.displayName}: role=${editRole}, status=${editStatus}, dept=${editDepartment || 'none'}.`,
      });
      await batch.commit();
      setEditingUid(null);
      onToast('success', `Updated access for ${acc.displayName}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${acc.uid}`);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Team, Roles &amp; Authentication Logs</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Invite staff and administrators by verified email, assign departments and permissions, manage account status, and review login activity.
        </p>
      </div>

      {/* Invite Form */}
      <form onSubmit={createInvite} className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
            <UserPlus className="w-4 h-4" />
          </div>
          <div>
            <h2 className="tp-card-title text-[#F8FAFC]">Invite Staff or Administrator</h2>
            <p className="text-xs text-[#94A3B8]">
              Recipients use the same unified Google Sign-In portal and are upgraded automatically once verified.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Google Account Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@example.com"
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Assigned Role</label>
            <select
              value={role}
              onChange={(e) => handleRolePreset(e.target.value as 'staff' | 'admin' | 'super_admin')}
              className="tp-input"
            >
              <option value="staff">Staff</option>
              <option value="admin">Admin</option>
              <option value="super_admin">Super Admin</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Department</label>
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="tp-input"
            >
              {DEPARTMENTS.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 lg:col-span-2">
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Job Position</label>
            <input
              type="text"
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              placeholder="e.g. Support Specialist, Payout Analyst"
              className="tp-input"
            />
          </div>
        </div>

        <div>
          <p className="text-xs font-medium text-[#CBD5E1] mb-2.5">Assigned Permissions</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {STAFF_PERMISSIONS.map((perm) => {
              const checked = permissions.includes(perm.id);
              return (
                <button
                  key={perm.id}
                  type="button"
                  onClick={() => toggleInvitePerm(perm.id)}
                  className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    checked
                      ? 'bg-[#00D98B]/10 border-[#00D98B]/35 text-[#F8FAFC]'
                      : 'bg-[#080F1B]/70 border-white/[0.08] text-[#94A3B8] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-semibold">{perm.label}</span>
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border ${
                        checked
                          ? 'bg-[#00D98B] border-[#00D98B] text-[#050A12]'
                          : 'border-white/20'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8] leading-snug">{perm.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Creating Invite...' : 'Send Role Invite'}
          </button>
        </div>
      </form>

      {/* Pending / Claimed Invites */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="tp-card-title text-[#F8FAFC]">Role Invitations</h2>
          <span className="text-xs text-[#94A3B8] tabular-nums">{invites.length} records</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#080F1B]/70 text-xs text-[#94A3B8] border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-6 font-medium">Email</th>
                <th className="py-3 px-4 font-medium">Role &amp; Dept</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Invited</th>
                <th className="py-3 px-6 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 px-6 text-center text-[#94A3B8] text-xs">
                    Loading invitations...
                  </td>
                </tr>
              ) : invites.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 px-6 text-center text-[#94A3B8] text-xs">
                    No staff or administrator invitations created yet.
                  </td>
                </tr>
              ) : (
                invites.map((inv) => (
                  <tr key={inv.id} className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-6 text-[#F8FAFC] font-medium">{inv.email}</td>
                    <td className="py-3.5 px-4 text-xs text-[#CBD5E1]">
                      <span className="text-[#38BDF8] font-semibold">{ROLE_LABELS[inv.role]}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{inv.department}</span>
                      {inv.position && <div className="text-[#94A3B8]">{inv.position}</div>}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusLabel status={inv.status} />
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#94A3B8] tabular-nums">
                      {formatDateTime(inv.createdAt)}
                    </td>
                    <td className="py-3.5 px-6 text-right space-x-2 whitespace-nowrap">
                      {inv.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => revokeInvite(inv)}
                          className="text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeInvite(inv)}
                        aria-label={`Delete invite for ${inv.email}`}
                        className="inline-flex items-center p-1.5 text-[#94A3B8] hover:text-rose-300 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Central Account Registry */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#C4B5FD]" />
            <h2 className="tp-card-title text-[#F8FAFC]">Central Account Registry</h2>
          </div>
          <span className="text-xs text-[#94A3B8] tabular-nums">{accounts.length} accounts</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#080F1B]/70 text-xs text-[#94A3B8] border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-6 font-medium">Account</th>
                <th className="py-3 px-4 font-medium">Role &amp; Assignment</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Last Login</th>
                <th className="py-3 px-6 font-medium text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {accounts.map((acc) => {
                const isEditing = editingUid === acc.uid;
                return (
                  <tr key={acc.uid} className="align-top hover:bg-white/[0.02]">
                    <td className="py-3.5 px-6">
                      <p className="font-medium text-[#F8FAFC]">{acc.displayName}</p>
                      <p className="text-xs text-[#94A3B8]">{acc.email || acc.uid}</p>
                    </td>
                    <td className="py-3.5 px-4">
                      {isEditing ? (
                        <div className="space-y-2 min-w-[220px]">
                          <select
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value as UserRole)}
                            className="tp-input py-1.5 text-xs"
                          >
                            <option value="client">Client</option>
                            <option value="staff">Staff</option>
                            <option value="admin">Admin</option>
                            <option value="super_admin">Super Admin</option>
                          </select>
                          <input
                            type="text"
                            value={editDepartment}
                            onChange={(e) => setEditDepartment(e.target.value)}
                            placeholder="Department"
                            className="tp-input py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={editPosition}
                            onChange={(e) => setEditPosition(e.target.value)}
                            placeholder="Position"
                            className="tp-input py-1.5 text-xs"
                          />
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {STAFF_PERMISSIONS.map((p) => {
                              const on = editPerms.includes(p.id);
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => toggleEditPerm(p.id)}
                                  className={`px-2 py-0.5 text-[10px] rounded border cursor-pointer ${
                                    on
                                      ? 'bg-[#00D98B]/15 border-[#00D98B]/40 text-[#00D98B]'
                                      : 'border-white/15 text-[#94A3B8]'
                                  }`}
                                >
                                  {p.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs">
                          <span className="font-semibold text-[#C4B5FD]">{ROLE_LABELS[acc.role]}</span>
                          {acc.department && (
                            <span className="text-[#CBD5E1]"> · {acc.department}</span>
                          )}
                          {acc.position && (
                            <div className="text-[#94A3B8]">{acc.position}</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      {isEditing ? (
                        <select
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                          className="tp-input py-1.5 text-xs min-w-[120px]"
                        >
                          <option value="active">active</option>
                          <option value="pending">pending</option>
                          <option value="suspended">suspended</option>
                          <option value="disabled">disabled</option>
                        </select>
                      ) : (
                        <StatusLabel status={acc.status} />
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDateTime(acc.lastLoginAt || acc.updatedAt)}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => saveAccountUpdate(acc)}
                            className="px-3 py-1.5 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-lg cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingUid(null)}
                            className="px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startEdit(acc)}
                          className="glass-btn px-3 py-1.5 text-xs font-medium text-[#F8FAFC] rounded-lg cursor-pointer"
                        >
                          Manage
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Authentication Logs */}
      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="tp-card-title text-[#F8FAFC]">Authentication &amp; Login Activity</h2>
          <span className="text-xs text-[#94A3B8] tabular-nums">Latest {authLogs.length} events</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#080F1B]/70 text-xs text-[#94A3B8] border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-6 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Account</th>
                <th className="py-3 px-4 font-medium">Event</th>
                <th className="py-3 px-6 font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {authLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-6 text-center text-[#94A3B8] text-xs">
                    No authentication events recorded yet.
                  </td>
                </tr>
              ) : (
                authLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-6 text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="text-[#F8FAFC] font-medium">{log.email}</div>
                      <div className="text-[#C4B5FD]">{ROLE_LABELS[log.role]}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-[#38BDF8] whitespace-nowrap">
                      {log.event.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 px-6 text-xs text-[#CBD5E1]/85">{log.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
