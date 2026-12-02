'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { captureLandingAttribution } from '@/lib/form-attribution';

// Mount on every page so campaign parameters are captured before a visitor opens a form.
export default function LandingAttributionCapture() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    captureLandingAttribution();
  }, [pathname, searchParams]);

  return null;
}
