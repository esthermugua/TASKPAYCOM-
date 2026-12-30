import { CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  type: 'success' | 'error';
  text: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;
  const isSuccess = toast.type === 'success';
  return (
    <div className="fixed bottom-5 right-5 z-50 max-w-sm w-[calc(100vw-2.5rem)] sm:w-auto">
      <div
        role="status"
        className={`flex items-start gap-3 px-4 py-3 rounded-xl border shadow-2xl text-sm font-medium backdrop-blur-xl ${
          isSuccess
            ? 'bg-[#0D1726]/95 text-[#F8FAFC] border-[#00D98B]/35'
            : 'bg-[#1a0d14]/95 text-rose-100 border-rose-500/40'
        }`}
      >
        {isSuccess ? (
          <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
        ) : (
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
        )}
        <span className="flex-1 leading-snug">{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="shrink-0 p-0.5 rounded text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
