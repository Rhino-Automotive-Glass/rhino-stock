"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { signOut } from "@/app/lib/auth/actions";
import { branding, installation } from "@/app/lib/deployment";
import { ThemeToggle } from "@/components/theme";

// This installation's Access, when it is configured (NEXT_PUBLIC_ACCESS_URL,
// validated at build time as an app of the same installation). Never taken
// from the request or the page's address.
const accessHref = installation.accessOrigin ? `${installation.accessOrigin}/` : null;
const accessName = branding.name ? `${branding.name} Access` : "Access";

const itemClass =
  "flex min-h-11 items-center w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors";

export function UserMenu() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && menuOpen) {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  return (
    <div className="flex items-center gap-2">
      <ThemeToggle />
      <div className="relative" ref={menuRef}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setMenuOpen(!menuOpen)}
          className="flex items-center justify-center w-11 h-11 rounded-full bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
          aria-label="Menú de usuario"
          aria-expanded={menuOpen}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-6 w-6 text-gray-600 dark:text-gray-300"
            viewBox="0 0 24 24"
            fill="currentColor"
          >
            <path
              fillRule="evenodd"
              d="M7.5 6a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM3.751 20.105a8.25 8.25 0 0116.498 0 .75.75 0 01-.437.695A18.683 18.683 0 0112 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 01-.437-.695z"
              clipRule="evenodd"
            />
          </svg>
        </button>

        {menuOpen && (
          <div className="absolute right-0 mt-2 w-48 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700 py-1 z-50">
            <Link
              href="/account/password"
              onClick={() => setMenuOpen(false)}
              className={itemClass}
            >
              Cambiar contraseña
            </Link>
            {accessHref && (
              <a href={accessHref} className={itemClass}>
                Ir a {accessName}
              </a>
            )}
            <button
              data-leaves-page
              onClick={() => {
                setMenuOpen(false);
                signOut();
              }}
              className={itemClass}
            >
              Cerrar sesión
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
