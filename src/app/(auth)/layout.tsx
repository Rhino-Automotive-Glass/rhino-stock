import { AuthLayout } from '@rhino-automotive-glass/auth-ui'

// One AuthLayout for every auth page, so titles and background never drift.
export default function AuthRootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <AuthLayout
      backgroundImage="/parabrisas-medallones-van-camioneta-autobuses.webp"
      backgroundAlt="Rhino Automotive Glass"
      title="Primeko Stock"
      subtitle="Sistema de Inventario"
    >
      {children}
    </AuthLayout>
  )
}
