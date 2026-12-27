import { AuthLayout } from '@rhino-automotive-glass/auth-ui'
import { branding } from '@/app/lib/deployment'

// One AuthLayout for every auth page, so titles and background never drift.
// Name and background are the installation's (NEXT_PUBLIC_BRAND_*).
export default function AuthRootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <AuthLayout
      backgroundImage={branding.authBackground}
      backgroundAlt={branding.organization ?? branding.productName}
      title={branding.productName}
      subtitle="Sistema de Inventario"
    >
      {children}
    </AuthLayout>
  )
}
