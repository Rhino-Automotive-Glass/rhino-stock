"use client";

interface ScanAlertProps {
  title: string;
  detail?: string | null;
  /** What the person can do besides closing it. */
  action?: { label: string; onClick: () => void };
  onClose: () => void;
}

/** Covers the page until the person closes it, so it cannot be missed. */
export function ScanAlert({ title, detail, action, onClose }: ScanAlertProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="scan-alert-title"
        aria-describedby={detail ? "scan-alert-detail" : undefined}
        className="w-full max-w-md rounded-xl border-4 border-amber-500 bg-white dark:bg-gray-800 p-6 space-y-4"
      >
        <h3 id="scan-alert-title" className="text-xl font-semibold text-gray-900 dark:text-white">
          ⚠ {title}
        </h3>
        {detail && (
          <p id="scan-alert-detail" className="text-gray-700 dark:text-gray-200 break-words">
            {detail}
          </p>
        )}
        <div className="space-y-3">
          {action && (
            <button type="button" onClick={action.onClick} className="btn btn-primary btn-md w-full">
              {action.label}
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="btn btn-md w-full border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}
