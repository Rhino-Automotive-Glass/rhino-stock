import type { Metadata } from "next";
import { ProductCatalog } from "@/components/products/ProductCatalog";
import { ProductsPage } from "@/components/products/ProductsPage";
import { parseProductFilters } from "@/app/lib/products/filters";
import { loadProducts } from "@/app/lib/products/list";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Productos") };

/** Productos: the catalog. Importing a file is under it, in importar/. */
export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = parseProductFilters(await searchParams);
  return (
    <ProductsPage
      title="Productos"
      intro="Lo que se puede elegir al imprimir etiquetas. Las que ya están impresas siguen funcionando aunque cambies o desactives su producto."
    >
      {async ({ supabase, userId, limits }) => (
        <ProductCatalog
          key={userId}
          userId={userId}
          limits={limits}
          filters={filters}
          list={await loadProducts(supabase, filters)}
        />
      )}
    </ProductsPage>
  );
}
