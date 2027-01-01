import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  createGmailFilter,
  deleteGmailFilter,
  getGmailVacationSettings,
  GmailApiError,
  listGmailFilters,
  listGmailSendAs,
  updateGmailSignature,
  updateGmailVacationSettings,
  type GmailFilterItem,
  type GmailLabel,
  type GmailSendAsAlias,
  type GmailVacationSettings,
} from '../../lib/gmailClient';

interface GmailSettingsPanelProps {
  token: string;
  labels: GmailLabel[];
  onUnauthorized: () => void;
  onAudit: (action: string, subject: string, result: 'success' | 'failed', errorMessage?: string) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

type SettingsConfirm =
  | { kind: 'vacation'; payload: GmailVacationSettings }
  | { kind: 'signature'; sendAsEmail: string; signature: string }
  | { kind: 'create_filter' }
  | { kind: 'delete_filter'; filter: GmailFilterItem };

export function GmailSettingsPanel({
  token,
  labels,
  onUnauthorized,
  onAudit,
  onToast,
}: GmailSettingsPanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [vacation, setVacation] = useState<GmailVacationSettings>({
    enableAutoReply: false,
    responseSubject: '',
    responseBodyPlainText: '',
    restrictToContacts: false,
    restrictToDomain: false,
  });
  const [aliases, setAliases] = useState<GmailSendAsAlias[]>([]);
  const [selectedAlias, setSelectedAlias] = useState('');
  const [signatureDraft, setSignatureDraft] = useState('');
  const [filters, setFilters] = useState<GmailFilterItem[]>([]);

  // New filter inputs
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [filterHasAtt, setFilterHasAtt] = useState(false);
  const [filterAddLabel, setFilterAddLabel] = useState('');
  const [filterArchive, setFilterArchive] = useState(false);
  const [filterMarkRead, setFilterMarkRead] = useState(false);

  const [confirm, setConfirm] = useState<SettingsConfirm | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [vac, sendAsList, filterList] = await Promise.all([
        getGmailVacationSettings(token),
        listGmailSendAs(token),
        listGmailFilters(token),
      ]);
      setVacation(vac);
      setAliases(sendAsList);
      const primary = sendAsList.find((a) => a.isPrimary) || sendAsList[0];
      if (primary) {
        setSelectedAlias(primary.sendAsEmail);
        setSignatureDraft(primary.signature || '');
      }
      setFilters(filterList);
    } catch (err) {
      if (err instanceof GmailApiError && err.kind === 'expired') {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load Gmail settings.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const executeConfirmed = async () => {
    if (!confirm) return;
    setSaving(true);
    try {
      if (confirm.kind === 'vacation') {
        await updateGmailVacationSettings(token, confirm.payload);
        onAudit('SETTINGS_VACATION_UPDATED', confirm.payload.enableAutoReply ? 'Auto-reply enabled' : 'Auto-reply disabled', 'success');
        onToast('success', 'Gmail vacation responder updated.');
      } else if (confirm.kind === 'signature') {
        await updateGmailSignature(token, confirm.sendAsEmail, confirm.signature);
        onAudit('SETTINGS_SIGNATURE_UPDATED', confirm.sendAsEmail, 'success');
        onToast('success', `Signature updated for ${confirm.sendAsEmail}.`);
        await loadSettings();
      } else if (confirm.kind === 'create_filter') {
        const addLabelIds = filterAddLabel ? [filterAddLabel] : [];
        const removeLabelIds: string[] = [];
        if (filterArchive) removeLabelIds.push('INBOX');
        if (filterMarkRead) removeLabelIds.push('UNREAD');
        await createGmailFilter(token, {
          criteria: {
            ...(filterFrom.trim() ? { from: filterFrom.trim() } : {}),
            ...(filterTo.trim() ? { to: filterTo.trim() } : {}),
            ...(filterSubject.trim() ? { subject: filterSubject.trim() } : {}),
            ...(filterQuery.trim() ? { query: filterQuery.trim() } : {}),
            ...(filterHasAtt ? { hasAttachment: true } : {}),
          },
          action: {
            ...(addLabelIds.length ? { addLabelIds } : {}),
            ...(removeLabelIds.length ? { removeLabelIds } : {}),
          },
        });
        onAudit('FILTER_CREATED', filterFrom || filterSubject || filterQuery || 'Custom filter', 'success');
        onToast('success', 'Gmail filter created.');
        setFilterFrom('');
        setFilterTo('');
        setFilterSubject('');
        setFilterQuery('');
        setFilterHasAtt(false);
        setFilterAddLabel('');
        setFilterArchive(false);
        setFilterMarkRead(false);
        await loadSettings();
      } else if (confirm.kind === 'delete_filter') {
        await deleteGmailFilter(token, confirm.filter.id);
        onAudit('FILTER_DELETED', confirm.filter.id, 'success');
        onToast('success', 'Gmail filter deleted.');
        setFilters((prev) => prev.filter((f) => f.id !== confirm.filter.id));
      }
      setConfirm(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update Gmail settings.';
      onAudit('SETTINGS_ERROR', confirm.kind, 'failed', msg);
      if (err instanceof GmailApiError && err.kind === 'expired') {
        onUnauthorized();
      } else {
        onToast('error', msg);
      }
      setConfirm(null);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
        Loading Gmail settings &amp; filters...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="tp-card-title text-[#F8FAFC]">Mailbox Settings &amp; Filters</h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Changes apply directly to your connected Google Gmail account and require explicit confirmation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSettings()}
          className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#F8FAFC] rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Reload
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Vacation Responder */}
        <div className="glass-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#F8FAFC]">Vacation Auto-Responder</h3>
            <span className={`text-[11px] font-medium ${vacation.enableAutoReply ? 'text-[#00D98B]' : 'text-[#94A3B8]'}`}>
              {vacation.enableAutoReply ? 'Active' : 'Disabled'}
            </span>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={vacation.enableAutoReply}
              onChange={(e) => setVacation((v) => ({ ...v, enableAutoReply: e.target.checked }))}
              className="accent-[#00D98B]"
            />
            Enable automatic replies for incoming mail
          </label>
          <div>
            <label className="block text-[11px] text-[#94A3B8] mb-1">Auto-reply Subject</label>
            <input
              value={vacation.responseSubject}
              onChange={(e) => setVacation((v) => ({ ...v, responseSubject: e.target.value }))}
              placeholder="Out of office / Support hours"
              className="tp-input text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#94A3B8] mb-1">Auto-reply Message (plain text)</label>
            <textarea
              rows={4}
              value={vacation.responseBodyPlainText}
              onChange={(e) => setVacation((v) => ({ ...v, responseBodyPlainText: e.target.value }))}
              placeholder="Thank you for contacting TASKPAY.COM. Our team will respond shortly..."
              className="tp-input text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-[#CBD5E1]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={vacation.restrictToContacts}
                onChange={(e) => setVacation((v) => ({ ...v, restrictToContacts: e.target.checked }))}
                className="accent-[#00D98B]"
              />
              Contacts only
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={vacation.restrictToDomain}
                onChange={(e) => setVacation((v) => ({ ...v, restrictToDomain: e.target.checked }))}
                className="accent-[#00D98B]"
              />
              Organization domain only
            </label>
          </div>
          <button
            type="button"
            onClick={() => setConfirm({ kind: 'vacation', payload: vacation })}
            className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save Auto-Responder
          </button>
        </div>

        {/* Send-As Signature */}
        <div className="glass-panel rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#F8FAFC]">Send-As Identities &amp; Signature</h3>
          {aliases.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">No Send-As identities returned by Google.</p>
          ) : (
            <>
              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1">Select Alias</label>
                <select
                  value={selectedAlias}
                  onChange={(e) => {
                    const email = e.target.value;
                    setSelectedAlias(email);
                    const match = aliases.find((a) => a.sendAsEmail === email);
                    setSignatureDraft(match?.signature || '');
                  }}
                  className="tp-input text-xs"
                >
                  {aliases.map((a) => (
                    <option key={a.sendAsEmail} value={a.sendAsEmail}>
                      {a.sendAsEmail} {a.isPrimary ? '(Primary)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1">Signature Text</label>
                <textarea
                  rows={5}
                  value={signatureDraft}
                  onChange={(e) => setSignatureDraft(e.target.value)}
                  placeholder="TASKPAY.COM Support Team"
                  className="tp-input text-xs"
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B]" />
                  {aliases.find((a) => a.sendAsEmail === selectedAlias)?.verificationStatus || 'verified'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setConfirm({ kind: 'signature', sendAsEmail: selectedAlias, signature: signatureDraft })
                  }
                  className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Update Signature
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Filters Management */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-[#38BDF8]" />
          <h3 className="text-sm font-semibold text-[#F8FAFC]">Gmail Filters ({filters.length})</h3>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!filterFrom.trim() && !filterTo.trim() && !filterSubject.trim() && !filterQuery.trim() && !filterHasAtt) {
              onToast('error', 'Enter at least one filter criterion.');
              return;
            }
            if (!filterAddLabel && !filterArchive && !filterMarkRead) {
              onToast('error', 'Choose at least one action for the filter.');
              return;
            }
            setConfirm({ kind: 'create_filter' });
          }}
          className="rounded-xl bg-[#080F1B]/70 border border-white/[0.08] p-4 space-y-3"
        >
          <p className="text-xs font-medium text-[#CBD5E1]">Create a new filter</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <input value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} placeholder="From (e.g. @domain.com)" className="tp-input text-xs py-1.5" />
            <input value={filterTo} onChange={(e) => setFilterTo(e.target.value)} placeholder="To" className="tp-input text-xs py-1.5" />
            <input value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)} placeholder="Subject contains" className="tp-input text-xs py-1.5" />
            <input value={filterQuery} onChange={(e) => setFilterQuery(e.target.value)} placeholder="Has words / query" className="tp-input text-xs py-1.5" />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#CBD5E1]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={filterHasAtt} onChange={(e) => setFilterHasAtt(e.target.checked)} className="accent-[#00D98B]" />
              Has attachment
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={filterArchive} onChange={(e) => setFilterArchive(e.target.checked)} className="accent-[#00D98B]" />
              Skip Inbox (Archive)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={filterMarkRead} onChange={(e) => setFilterMarkRead(e.target.checked)} className="accent-[#00D98B]" />
              Mark as read
            </label>
            <select
              value={filterAddLabel}
              onChange={(e) => setFilterAddLabel(e.target.value)}
              className="bg-[#0D1726] border border-white/15 rounded-lg px-2.5 py-1 text-xs text-[#F8FAFC]"
            >
              <option value="">No custom label</option>
              {labels.map((l) => (
                <option key={l.id} value={l.id}>Apply label: {l.name}</option>
              ))}
            </select>
            <button
              type="submit"
              className="ml-auto glass-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#00D98B] rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Filter
            </button>
          </div>
        </form>

        {filters.length === 0 ? (
          <p className="text-xs text-[#94A3B8]">No custom Gmail filters configured on this account.</p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filters.map((f) => {
              const criteriaParts = [
                f.criteria?.from ? `From: ${f.criteria.from}` : '',
                f.criteria?.to ? `To: ${f.criteria.to}` : '',
                f.criteria?.subject ? `Subject: ${f.criteria.subject}` : '',
                f.criteria?.query ? `Query: ${f.criteria.query}` : '',
                f.criteria?.hasAttachment ? 'Has attachment' : '',
              ].filter(Boolean);
              const actionParts = [
                ...(f.action?.addLabelIds || []).map((id) => `Add: ${labels.find((l) => l.id === id)?.name || id}`),
                ...(f.action?.removeLabelIds || []).map((id) => `Remove: ${id}`),
                f.action?.forward ? `Forward: ${f.action.forward}` : '',
              ].filter(Boolean);
              return (
                <div key={f.id} className="py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[#F8FAFC] break-words">{criteriaParts.join(' · ') || 'All matching mail'}</p>
                    <p className="text-[#94A3B8] break-words">{actionParts.join(' · ') || 'No action listed'}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete filter"
                    onClick={() => setConfirm({ kind: 'delete_filter', filter: f })}
                    className="glass-btn p-1.5 text-[#94A3B8] hover:text-rose-400 rounded-lg shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal */}
      {confirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/85 backdrop-blur-sm" onClick={() => !saving && setConfirm(null)} />
          <div className="relative z-10 w-full max-w-md glass-panel rounded-2xl p-6 space-y-4 border border-amber-400/25">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-[#CBD5E1]">
                <h4 className="text-sm font-semibold text-[#F8FAFC]">
                  {confirm.kind === 'vacation' && 'Update Gmail vacation responder?'}
                  {confirm.kind === 'signature' && 'Update Send-As signature?'}
                  {confirm.kind === 'create_filter' && 'Create new Gmail filter?'}
                  {confirm.kind === 'delete_filter' && 'Delete Gmail filter?'}
                </h4>
                <p>
                  {confirm.kind === 'vacation' &&
                    `Auto-replies will be ${confirm.payload.enableAutoReply ? 'enabled' : 'disabled'} on your connected Gmail account.`}
                  {confirm.kind === 'signature' &&
                    `This replaces the Gmail signature for ${confirm.sendAsEmail}.`}
                  {confirm.kind === 'create_filter' &&
                    'Incoming messages matching your criteria will be automatically processed by Gmail.'}
                  {confirm.kind === 'delete_filter' &&
                    'This permanently removes the selected filter rule from Gmail.'}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirm(null)}
                className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void executeConfirmed()}
                className={`px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-60 ${
                  confirm.kind === 'delete_filter'
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12]'
                }`}
              >
                {saving ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
