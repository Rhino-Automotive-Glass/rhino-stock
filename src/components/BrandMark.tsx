import Image from "next/image";
import { branding } from "@/app/lib/deployment";

/**
 * The installation's logo (NEXT_PUBLIC_BRAND_LOGO), or Stock's box mark when
 * it has none: Rhino's profile and neutral installations show the box.
 */
export function BrandMark() {
  if (branding.logo) {
    return <Image src={branding.logo} alt="" width={40} height={40} className="w-10 h-10 rounded-lg object-contain" priority />;
  }
  return (
    <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center">
      <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
        />
      </svg>
    </div>
  );
}
