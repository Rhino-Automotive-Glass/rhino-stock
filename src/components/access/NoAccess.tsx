import { PageTitle } from "@/components/PageShell";
import { ErrorMessage } from "@/components/pieces/ErrorMessage";

/**
 * Instead of a section that this person may not use. Not being able to check
 * is said as what it is: a failure, never "your account cannot".
 */
export function NoAccess({
  title,
  isChecked,
  children,
}: {
  title: string;
  isChecked: boolean;
  /** Why not, and what to do. */
  children: React.ReactNode;
}) {
  if (isChecked) return <PageTitle title={title}>{children}</PageTitle>;
  return (
    <>
      <PageTitle title={title} />
      <ErrorMessage>No se pudo comprobar tu permiso. Recarga la página para intentar de nuevo.</ErrorMessage>
    </>
  );
}
