"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { PencilIcon } from "@/components/racks/icons";
import { productsHref, type ProductFilters } from "@/app/lib/products/filters";
import type { ProductList } from "@/app/lib/products/list";
import type { Product, ProductLimits, ProductSaved } from "@/types/products";
import { ProductActive } from "./ProductActive";
import { secondaryButton } from "./ProductDialog";
import { ProductForm } from "./ProductForm";
import { ProductSearch } from "./ProductSearch";
import { ProductText } from "./ProductText";
import { SessionGate } from "./SessionGate";
import { useSessionGuard } from "./useSessionGuard";

type Open = { kind: "new" } | { kind: "edit" | "active"; product: Product };

/**
 * Every list this browser page has shown. Next.js keeps the pages it leaves
 * and brings the same object with Back: old data, perhaps of another session.
 */
const shownLists = new WeakSet<ProductList>();

const DONE: Record<ProductSaved["result"], string> = {
  created: "Se agregó",
  updated: "Se guardó",
  unchanged: "No había nada que cambiar en",
};

const versionKey = ({ id, version }: Product) => `${id} ${version}`;

const count = (total: number) => `${total.toLocaleString("es-MX")} ${total === 1 ? "producto" : "productos"}`;

/**
 * One page of the catalog and the windows that change it. The address holds
 * the search, the filter and the page; the server sends the rows. After a
 * change, `router.refresh()` brings the same page again without moving the
 * person. The parent gives it the user as `key`: another account starts empty.
 */
export function ProductCatalog({
  userId,
  limits,
  filters,
  list,
}: {
  userId: string;
  limits: ProductLimits;
  filters: ProductFilters;
  list: ProductList;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState<Open | null>(null);
  const [saved, setSaved] = useState<ProductSaved | null>(null);
  // What each version saved over here became. Until a new enough list comes, its
  // rows have old versions, and a change of one would be refused as stale.
  const [became, setBecame] = useState<ReadonlyMap<string, Product>>(new Map());
  const [locked, setLocked] = useState<string | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const keepsFocus = useRef(false);

  const [isFresh] = useState(() => !shownLists.has(list));
  const lock = useCallback((message: string) => {
    setLocked(message);
    setOpen(null);
    setSaved(null);
    setBecame(new Map());
  }, []);
  const guard = useSessionGuard(userId, isFresh, lock);
  const { trust } = guard;

  useEffect(() => {
    shownLists.add(list);
    // The button that had the focus may have left with its row.
    if (keepsFocus.current && document.activeElement === document.body) results.current?.focus();
    keepsFocus.current = false;
  }, [list]);

  // What Back brought is this session's, but it may be old.
  useEffect(() => {
    if (!isFresh && trust === "ok") startTransition(() => router.refresh());
    // Once, when the first answer comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFresh, trust === "ok"]);

  const refresh = () => {
    keepsFocus.current = true;
    startTransition(() => router.refresh());
  };

  const go = (to: Partial<ProductFilters>) => {
    setSaved(null);
    keepsFocus.current = true;
    startTransition(() => {
      const href = productsHref(to);
      if (href === productsHref(filters)) router.refresh();
      else router.push(href);
    });
  };

  const windowProps = {
    userId,
    isHidden: trust !== "ok",
    onLocked: lock,
    onSaved: (answer: ProductSaved) => {
      setSaved(answer);
      if (open && open.kind !== "new" && open.product.version !== answer.product.version) {
        setBecame(new Map(became).set(versionKey(open.product), answer.product));
      }
      setOpen(null);
      refresh();
    },
    onClose: (isOutdated: boolean) => {
      setOpen(null);
      if (isOutdated) refresh();
    },
  };
  const current = (row: Product) => {
    let product = row;
    for (let next; (next = became.get(versionKey(product))); ) product = next;
    return product;
  };
  const isFiltered = filters.q !== "" || filters.estado !== "todos";
  const show = (next: Open) => {
    setSaved(null);
    setOpen(next);
  };

  return (
    <>
      <SessionGate guard={guard} locked={locked}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <ProductSearch filters={filters} maxLength={limits.query_length} onSearch={go} />
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Link href="/productos/importar" prefetch={false} className={`${secondaryButton} flex-1 whitespace-nowrap sm:flex-none`}>
              Importar productos
            </Link>
            <button
              type="button"
              onClick={() => show({ kind: "new" })}
              className="btn btn-primary btn-md flex-1 whitespace-nowrap sm:flex-none"
            >
              Agregar producto
            </button>
          </div>
        </div>

        <div role="status" className="empty:hidden">
          {saved && (
            <p className="rounded-lg border border-green-200 bg-green-50 p-4 font-medium text-green-800 dark:border-green-800 dark:bg-green-900/30 dark:text-green-200">
              {DONE[saved.result]} <ProductText text={saved.product.sku} />.{" "}
              {saved.result === "updated" && !saved.product.active && "Está inactivo. "}
              {!isPending && list.ok && !list.products.some(({ id }) => id === saved.product.id) && (
                <CatalogLink to={{ q: saved.product.sku }} onGo={go} className="underline">
                  Verlo en la lista
                </CatalogLink>
              )}
            </p>
          )}
        </div>

        <div
          ref={results}
          tabIndex={-1}
          role="region"
          aria-label="Lista de productos"
          aria-busy={isPending}
          className={`space-y-4 transition-opacity ${isPending ? "opacity-60" : ""}`}
        >
          <p role="status" className="text-sm text-gray-600 dark:text-gray-400">
            {isPending
              ? "Cargando productos…"
              : list.ok && `${count(list.total)}${isFiltered ? " con esta búsqueda" : ""}, por código`}
          </p>

          {!list.ok ? (
            <>
              <ErrorMessage>
                {list.reason === "too_long"
                  ? `La búsqueda puede tener hasta ${limits.query_length} caracteres.`
                  : "No se pudieron cargar los productos."}
              </ErrorMessage>
              {list.reason === "failed" && (
                <button type="button" onClick={refresh} className={secondaryButton}>
                  Reintentar
                </button>
              )}
            </>
          ) : list.products.length > 0 ? (
            <ul className="card divide-y divide-gray-200 dark:divide-gray-700">
              {list.products.map(current).map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  onEdit={() => show({ kind: "edit", product })}
                  onActive={() => show({ kind: "active", product })}
                />
              ))}
            </ul>
          ) : (
            <div className="card p-8 text-center text-gray-600 dark:text-gray-300">
              {list.total > 0 ? (
                "No hay más productos en esta página."
              ) : isFiltered ? (
                <>
                  <p>Ningún producto coincide con lo que buscas.</p>
                  <CatalogLink to={{}} onGo={go} className="mt-2 inline-block font-medium text-blue-600 underline dark:text-blue-400">
                    Ver todos los productos
                  </CatalogLink>
                </>
              ) : (
                "Todavía no hay productos. Agrega el primero para poder imprimir etiquetas."
              )}
            </div>
          )}

          {list.ok && (filters.despues || list.nextAfter) && (
            <nav aria-label="Páginas" className="flex flex-wrap justify-between gap-2">
              {filters.despues ? (
                <CatalogLink to={{ ...filters, despues: null }} onGo={go} className={secondaryButton}>
                  Primera página
                </CatalogLink>
              ) : (
                <span />
              )}
              {list.nextAfter && (
                <CatalogLink to={{ ...filters, despues: list.nextAfter }} onGo={go} className={secondaryButton}>
                  Página siguiente
                </CatalogLink>
              )}
            </nav>
          )}
        </div>
      </SessionGate>

      {open?.kind === "active" ? (
        <ProductActive product={open.product} {...windowProps} />
      ) : (
        open && (
          <ProductForm
            product={open.kind === "edit" ? open.product : null}
            limits={limits}
            onShow={(sku) => {
              setOpen(null);
              go({ q: sku });
            }}
            {...windowProps}
          />
        )
      )}
    </>
  );
}

/** Another view of the catalog: a real address, for a new tab too, opened by `onGo` here. */
function CatalogLink({
  to,
  onGo,
  className,
  children,
}: {
  to: Partial<ProductFilters>;
  onGo: (to: Partial<ProductFilters>) => void;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={productsHref(to)}
      prefetch={false}
      onNavigate={(event) => {
        event.preventDefault();
        onGo(to);
      }}
      className={className}
    >
      {children}
    </Link>
  );
}

function ProductRow({
  product,
  onEdit,
  onActive,
}: {
  product: Product;
  onEdit: () => void;
  onActive: () => void;
}) {
  const { sku, name, barcode, active } = product;
  return (
    <li className="grid gap-x-6 gap-y-2 p-4 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,14rem)_5rem_auto] md:items-center">
      <p className="font-semibold text-gray-900 dark:text-white">
        <ProductText text={sku} />
      </p>
      <p className="text-gray-700 dark:text-gray-200">
        <ProductText text={name} empty="Sin nombre" />
      </p>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        <span className="block text-xs text-gray-500 dark:text-gray-400">Código de barras</span>
        <ProductText text={barcode} empty="No tiene" />
      </p>
      <p>
        <span
          className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${
            active
              ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200"
              : "bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-100"
          }`}
        >
          {active ? "Activo" : "Inactivo"}
        </span>
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={onEdit} aria-label={`Editar ${sku}`} className={`${secondaryButton} flex-1 gap-2 md:flex-none`}>
          <PencilIcon className="h-4 w-4" />
          Editar
        </button>
        <button
          type="button"
          onClick={onActive}
          aria-label={`${active ? "Desactivar" : "Reactivar"} ${sku}`}
          className={`${secondaryButton} flex-1 md:w-32 md:flex-none`}
        >
          {active ? "Desactivar" : "Reactivar"}
        </button>
      </div>
    </li>
  );
}
