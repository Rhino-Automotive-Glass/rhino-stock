import { ErrorMessage } from "@/components/pieces/ErrorMessage";
import { secondaryButton } from "./ProductDialog";
import type { useSessionGuard } from "./useSessionGuard";

/**
 * What the products pages show of `useSessionGuard`: the content while the
 * session is known to be the same, and nothing of it while nobody knows or
 * when it ended (`locked` says why).
 */
export function SessionGate({
  guard: { trust, checkAgain },
  locked,
  children,
}: {
  guard: ReturnType<typeof useSessionGuard>;
  locked: string | null;
  children: React.ReactNode;
}) {
  if (locked) {
    return (
      <div className="space-y-4">
        <ErrorMessage>{locked}</ErrorMessage>
        <button type="button" onClick={() => window.location.reload()} className={secondaryButton}>
          Recargar la página
        </button>
      </div>
    );
  }
  return (
    <>
      {trust === "checking" && <p role="status">Comprobando tu sesión…</p>}
      {trust === "unsure" && (
        <div className="space-y-4">
          <ErrorMessage>
            No se pudo comprobar tu sesión. Revisa la conexión: lo que estabas haciendo sigue aquí.
          </ErrorMessage>
          <button type="button" onClick={checkAgain} className={secondaryButton}>
            Reintentar
          </button>
        </div>
      )}
      <div hidden={trust !== "ok"} className="space-y-4">
        {children}
      </div>
    </>
  );
}
