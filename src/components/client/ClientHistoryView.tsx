import { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Download, History } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { downloadCsv, formatDateTime, formatDuration, formatMoney } from '../../lib/format';
import type { VideoCompletion } from '../../types';

export function ClientHistoryView() {
  const { authReady, firebaseUser, profile } = useAuth();
  const [items, setItems] = useState<VideoCompletion[]>([]);
  const [loading, setLoading] = useState(true);

  const uid = firebaseUser?.uid;
  const currency = profile?.currency || 'USD';

  useEffect(() => {
    if (!authReady || !uid) return;
    const load = async () => {
      setLoading(true);
      try {
        const snap = await getDocs(
          query(
            collection(db, 'videoCompletions'),
            where('userId', '==', uid),
            limit(100),
          ),
        );
        const rows = snap.docs
          .map((d) => d.data() as VideoCompletion)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setItems(rows);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'videoCompletions');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [authReady, uid]);

  const exportHistory = () => {
    const headers = ['Date', 'Campaign', 'Duration (sec)', 'Reward (USD)'];
    const rows = items.map((i) => [i.watchDate, i.taskTitle, String(i.watchedSeconds), i.rewardUsd.toFixed(2)]);
    downloadCsv('taskpaycom-viewing-history.csv', headers, rows);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Viewing History</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Verified campaign completions recorded in your account history.
          </p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={exportHistory}
            className="glass-btn inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        )}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="tp-card-title text-[#F8FAFC]">Completed Campaigns</h2>
          <span className="text-xs text-[#94A3B8] tabular-nums">{items.length} records</span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-white/[0.05] rounded-xl animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[#94A3B8] mx-auto mb-3 flex items-center justify-center">
              <History className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#F8FAFC]">No completed videos yet</p>
            <p className="text-xs text-[#94A3B8] mt-1">
              Open Video Tasks to watch verified campaigns and build your history.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#080F1B]/70 text-xs text-[#94A3B8] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-6 font-medium">Campaign</th>
                  <th className="py-3 px-4 font-medium">Duration</th>
                  <th className="py-3 px-4 font-medium">Completed</th>
                  <th className="py-3 px-6 font-medium text-right">Reward</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.025]">
                    <td className="py-3.5 px-6 font-medium text-[#F8FAFC]">{item.taskTitle}</td>
                    <td className="py-3.5 px-4 text-xs text-[#CBD5E1] tabular-nums">
                      {formatDuration(item.watchedSeconds)}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDateTime(item.createdAt) || item.watchDate}
                    </td>
                    <td className="py-3.5 px-6 text-right font-semibold text-[#00D98B] tabular-nums">
                      +{formatMoney(item.rewardUsd, currency)}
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
