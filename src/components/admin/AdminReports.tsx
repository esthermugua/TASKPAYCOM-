import { useEffect, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { Download, Search } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { downloadCsv, formatDateTime } from '../../lib/format';
import type { AuditLogItem, SubscriptionPayment, UserProfile, Withdrawal } from '../../types';

export function AdminReports() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const snap = await getDocs(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(150)),
        );
        setLogs(snap.docs.map((d) => d.data() as AuditLogItem));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'auditLogs');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const exportClients = async () => {
    const snap = await getDocs(query(collection(db, 'users'), limit(500)));
    const rows = snap.docs.map((d) => d.data() as UserProfile);
    downloadCsv(
      'taskpaycom-clients-report.csv',
      ['UID', 'Name', 'Country', 'Currency', 'Tier', 'Status', 'Wallet USD', 'Earned USD', 'Withdrawn USD'],
      rows.map((u) => [u.uid, u.displayName, u.country, u.currency, u.tier, u.status, u.walletBalance, u.totalEarned, u.totalWithdrawn]),
    );
  };

  const exportWithdrawals = async () => {
    const snap = await getDocs(query(collection(db, 'withdrawals'), limit(500)));
    const rows = snap.docs.map((d) => d.data() as Withdrawal);
    downloadCsv(
      'taskpaycom-withdrawals-report.csv',
      ['Reference', 'Client', 'Amount USD', 'Currency', 'Method', 'Bank', 'Account Number', 'Status'],
      rows.map((w) => [w.reference, w.userName, w.amountUsd, w.currency, w.method, w.bankName, w.accountNumber, w.status]),
    );
  };

  const exportPayments = async () => {
    const snap = await getDocs(query(collection(db, 'payments'), limit(500)));
    const rows = snap.docs.map((d) => d.data() as SubscriptionPayment);
    downloadCsv(
      'taskpaycom-subscriptions-report.csv',
      ['Paystack Reference', 'Client', 'Plan', 'Cycle', 'Amount USD', 'Currency', 'Status'],
      rows.map((p) => [p.paystackReference, p.userName, p.planTier, p.billingCycle, p.amountUsd, p.currency, p.status]),
    );
  };

  const exportAuditLogs = () => {
    downloadCsv(
      'taskpaycom-audit-logs.csv',
      ['ID', 'Actor', 'Action', 'Target Type', 'Target ID', 'Summary'],
      logs.map((l) => [l.id, l.actorEmail, l.action, l.targetType, l.targetId, l.summary]),
    );
  };

  const filtered = logs.filter((l) =>
    `${l.action} ${l.actorEmail} ${l.summary} ${l.targetType}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Reports &amp; Audit Logs</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Export operational CSV reports and inspect the immutable Super Admin action trail.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Clients Directory CSV', action: exportClients },
          { label: 'Withdrawals Ledger CSV', action: exportWithdrawals },
          { label: 'Subscriptions CSV', action: exportPayments },
          { label: 'Audit Logs CSV', action: exportAuditLogs },
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={item.action}
            className="glass-card rounded-2xl p-5 text-left cursor-pointer group"
          >
            <Download className="w-5 h-5 text-[#94A3B8] group-hover:text-[#00D98B] mb-3 transition-colors" />
            <p className="text-sm font-semibold text-[#F8FAFC]">{item.label}</p>
            <p className="text-xs text-[#94A3B8] mt-0.5">Download live snapshot</p>
          </button>
        ))}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="tp-card-title text-[#F8FAFC]">Immutable Audit Trail ({filtered.length})</h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs..."
              className="tp-input pl-9 py-1.5 text-sm"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-10 bg-white/[0.05] rounded-xl animate-pulse" />)}</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No audit logs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Action</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Summary</th>
                  <th className="py-3 px-6 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 px-6 tabular-nums text-xs font-semibold text-[#38BDF8] whitespace-nowrap">{l.action}</td>
                    <td className="py-3 px-4 text-xs text-[#94A3B8]">{l.actorEmail}</td>
                    <td className="py-3 px-4 text-xs text-[#E2E8F0]">{l.summary}</td>
                    <td className="py-3 px-6 text-right text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDateTime(l.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
