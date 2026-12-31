import { useState } from 'react';
import {
  Check,
  ClipboardCopy,
  ExternalLink,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  generateClientWorkplaceLink,
  logWorkplaceLinkShare,
  type WorkplaceAccessLinkRecord,
} from '../../lib/activationChecklist';
import type { UserProfile } from '../../types';

interface WorkplaceLinkPanelProps {
  client: UserProfile;
  clientPhone?: string;
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenFullActivation?: () => void;
}

export function WorkplaceLinkPanel({
  client,
  clientPhone,
  onToast,
  onOpenFullActivation,
}: WorkplaceLinkPanelProps) {
  const { firebaseUser } = useAuth();
  const [expiryHours, setExpiryHours] = useState<number>(168);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [generated, setGenerated] = useState<{
    link: WorkplaceAccessLinkRecord;
    url: string;
    mailtoUrl: string;
    whatsappUrl: string | null;
  } | null>(null);

  const actor = {
    uid: firebaseUser?.uid || '',
    email: firebaseUser?.email || 'admin',
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setCopied(false);
    try {
      const res = await generateClientWorkplaceLink({
        actor,
        client,
        expiresInHours: expiryHours,
        clientPhone: clientPhone || '',
      });
      setGenerated(res);
      onToast('success', 'Direct client workplace link generated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to generate workplace link.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!generated) return;
    try {
      await navigator.clipboard.writeText(generated.url);
      setCopied(true);
      void logWorkplaceLinkShare({ actor, link: generated.link, channel: 'copy' });
      onToast('success', 'Workplace link copied to clipboard.');
      window.setTimeout(() => setCopied(false), 3000);
    } catch {
      onToast('error', 'Clipboard unavailable. Copy the URL manually.');
    }
  };

  return (
    <div className="p-4 rounded-xl bg-[#38BDF8]/[0.05] border border-[#38BDF8]/25 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 text-[#38BDF8]" />
          <h4 className="text-xs font-bold text-[#F8FAFC] uppercase tracking-wider">
            Direct Client Workplace Link
          </h4>
        </div>
        {onOpenFullActivation && (
          <button
            type="button"
            onClick={onOpenFullActivation}
            className="text-[11px] font-semibold text-[#00D98B] hover:underline cursor-pointer"
          >
            Open 14-Point Activation Checklist →
          </button>
        )}
      </div>
      <p className="text-[11px] text-[#94A3B8]">
        Generates a signed, expiring, revocable link to <span className="font-mono text-[#CBD5E1]">/client</span>. Enforces authentication, email verification, approval, and ACTIVE status.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={expiryHours}
          onChange={(e) => setExpiryHours(Number(e.target.value))}
          className="tp-input w-auto text-xs py-1.5"
        >
          <option value={24} className="bg-[#080F1B]">24 hours</option>
          <option value={168} className="bg-[#080F1B]">7 days</option>
          <option value={336} className="bg-[#080F1B]">14 days</option>
          <option value={720} className="bg-[#080F1B]">30 days</option>
        </select>
        <button
          type="button"
          disabled={generating}
          onClick={() => void handleGenerate()}
          className="px-3.5 py-1.5 rounded-xl bg-[#38BDF8] text-[#050A12] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
        >
          {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
          {generated ? 'Regenerate Link' : 'Generate Workplace Link'}
        </button>
      </div>

      {generated && (
        <div className="space-y-2.5 pt-1">
          <input
            type="text"
            readOnly
            value={generated.url}
            className="tp-input font-mono text-[11px]"
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="glass-btn inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[#F8FAFC] cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#00D98B]" /> : <ClipboardCopy className="w-3.5 h-3.5 text-[#00D98B]" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
            <a
              href={generated.mailtoUrl}
              onClick={() => {
                void logWorkplaceLinkShare({ actor, link: generated.link, channel: 'email' });
                onToast('success', `Email composer opened for ${client.email}.`);
              }}
              className="glass-btn inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[#F8FAFC]"
            >
              <Mail className="w-3.5 h-3.5 text-[#38BDF8]" />
              Email
            </a>
            {generated.whatsappUrl ? (
              <a
                href={generated.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  void logWorkplaceLinkShare({ actor, link: generated.link, channel: 'whatsapp' });
                  onToast('success', `WhatsApp share opened for ${clientPhone}.`);
                }}
                className="glass-btn inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[#00D98B]"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </a>
            ) : (
              <button
                type="button"
                disabled
                title="No valid phone number on file"
                className="glass-btn inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[#64748B] opacity-60 cursor-not-allowed"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                No Phone
              </button>
            )}
            <a
              href={generated.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => void logWorkplaceLinkShare({ actor, link: generated.link, channel: 'open' })}
              className="glass-btn inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[#CBD5E1]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
