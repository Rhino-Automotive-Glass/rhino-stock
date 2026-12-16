const outline = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  viewBox: "0 0 24 24",
  "aria-hidden": true,
};

/** A warehouse: a low wide roof, walls and a big roll-up door. */
export function WarehouseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} {...outline}>
      <path d="M2 9.5 12 5l10 4.5" />
      <path d="M4 8.6V20h16V8.6" />
      <path d="M7 20v-8.5h10V20M7 14.5h10M7 17.3h10" />
    </svg>
  );
}

/** A rack: two uprights and its shelves, like in the sections bar. */
export function RackIcon({ className }: { className?: string }) {
  return (
    <svg className={className} {...outline}>
      <path d="M4 4v16M20 4v16M4 8h16M4 13h16M4 18h16" />
    </svg>
  );
}

export function PencilIcon({ className }: { className?: string }) {
  return (
    <svg className={className} {...outline}>
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4ZM13.5 6.5l4 4" />
    </svg>
  );
}

export function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} {...outline}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </svg>
  );
}
