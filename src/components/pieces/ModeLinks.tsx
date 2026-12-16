import Link from "next/link";

/** Links, not buttons: leaving a list that is not saved asks first, like any other link. */
export function ModeLinks({ isOut }: { isOut: boolean }) {
  const modes = [
    { href: "/racks", label: "Entrada", isCurrent: !isOut },
    { href: "/racks?modo=salida", label: "Salida", isCurrent: isOut },
  ];
  return (
    <nav aria-label="Modo" className="mb-6 max-w-xl flex border-b border-gray-200 dark:border-gray-700">
      {modes.map(({ href, label, isCurrent }) => (
        <Link
          key={href}
          href={href}
          aria-current={isCurrent ? "page" : undefined}
          className={`flex-1 px-4 py-3 -mb-px border-b-2 text-center font-medium transition-colors ${
            isCurrent
              ? "border-blue-600 text-blue-600 dark:text-blue-400"
              : "border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
