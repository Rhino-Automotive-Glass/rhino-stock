import type { Metadata } from "next";
import { ProductImport } from "@/components/products/ProductImport";
import { ProductsPage } from "@/components/products/ProductsPage";
import { branding, pageTitle } from "@/app/lib/deployment";

export const metadata: Metadata = { title: pageTitle(branding, "Importar productos") };

/** Adds and changes many products from a file: choose, review, confirm. */
export default function ImportPage() {
  return (
    <ProductsPage
      title="Importar productos"
      intro="Agrega o cambia muchos productos con un archivo de Excel o CSV. Primero ves qué va a cambiar; nada se guarda hasta que lo confirmas."
    >
      {({ userId, limits }) => <ProductImport key={userId} userId={userId} limits={limits} />}
    </ProductsPage>
  );
}
