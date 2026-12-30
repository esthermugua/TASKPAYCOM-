interface StatusLabelProps {
  status: string;
}

const LABELS: Record<string, { label: string; colorClass: string }> = {
  active: { label: 'Active', colorClass: 'text-[#00D98B]' },
  paid: { label: 'Paid', colorClass: 'text-[#00D98B]' },
  completed: { label: 'Completed', colorClass: 'text-[#00D98B]' },
  verified: { label: 'Verified', colorClass: 'text-[#00D98B]' },
  published: { label: 'Published', colorClass: 'text-[#00D98B]' },
  resolved: { label: 'Resolved', colorClass: 'text-[#00D98B]' },
  approved: { label: 'Approved', colorClass: 'text-[#38BDF8]' },
  pending: { label: 'Pending', colorClass: 'text-amber-300' },
  processing: { label: 'Processing', colorClass: 'text-[#38BDF8]' },
  in_review: { label: 'In Review', colorClass: 'text-[#C4B5FD]' },
  open: { label: 'Open', colorClass: 'text-amber-300' },
  rejected: { label: 'Rejected', colorClass: 'text-rose-400' },
  failed: { label: 'Failed', colorClass: 'text-rose-400' },
  suspended: { label: 'Suspended', colorClass: 'text-rose-400' },
  reversed: { label: 'Reversed', colorClass: 'text-[#94A3B8]' },
  hidden: { label: 'Hidden', colorClass: 'text-[#94A3B8]' },
  closed: { label: 'Closed', colorClass: 'text-[#64748B]' },
};

export function StatusLabel({ status }: StatusLabelProps) {
  const meta = LABELS[status] || {
    label: status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    colorClass: 'text-[#CBD5E1]',
  };
  return <span className={`text-xs font-semibold whitespace-nowrap ${meta.colorClass}`}>{meta.label}</span>;
}
