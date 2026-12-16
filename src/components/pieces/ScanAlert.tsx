"use client";

interface ScanAlertProps {
  title: string;
  detail?: string | null;
  /** A question has nothing wrong in it, so it does not look like a warning. */
  isQuestion?: boolean;
  /** What the person can do besides closing it. */
  action?: { label: string; onClick: () => void };
  /** A second choice, below the main one. */
  secondary?: { label: string; onClick: () => void };
  closeLabel?: string;
  onClose: () => void;
  /** More to fill in, such as a form, above the close button. */
  children?: React.ReactNode;
}

/** Covers the page until the person closes it, so it cannot be missed. */
export function ScanAlert({
  title,
  detail,
  isQuestion = false,
  action,
  secondary,
  closeLabel = "Entendido",
  onClose,
  children,
}: ScanAlertProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="scan-alert-title"
        aria-describedby={detail ? "scan-alert-detail" : undefined}
        className={`w-full max-w-md rounded-xl border-4 bg-white dark:bg-gray-800 p-6 space-y-4 ${
          isQuestion ? "border-blue-600" : "border-amber-500"
        }`}
      >
        <h3 id="scan-alert-title" className="text-xl font-semibold break-words text-gray-900 dark:text-white">
          {isQuestion ? title : `⚠ ${title}`}
        </h3>
        {detail && (
          <p id="scan-alert-detail" className="text-gray-700 dark:text-gray-200 break-words">
            {detail}
          </p>
        )}
        {children}
        <div className="space-y-3">
          {action && (
            <button type="button" onClick={action.onClick} className="btn btn-primary btn-md w-full">
              {action.label}
            </button>
          )}
          {secondary && (
            <button
              type="button"
              onClick={secondary.onClick}
              className="btn btn-md w-full border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
            >
              {secondary.label}
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="btn btn-md w-full border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
          >
            {closeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
