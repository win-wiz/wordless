'use client';

import { useEffect } from 'react';
import { ADSENSE_PUBLISHER_ID, canServeAds } from '@/lib/ads-config';

const ADSENSE_SCRIPT_ID = 'wordless-adsense-script';

export default function AdSenseInitializer() {
  useEffect(() => {
    if (!canServeAds()) {
      return;
    }

    if (document.getElementById(ADSENSE_SCRIPT_ID)) {
      return;
    }

    const scriptElement = document.createElement('script');
    scriptElement.id = ADSENSE_SCRIPT_ID;
    scriptElement.async = true;
    scriptElement.crossOrigin = 'anonymous';
    scriptElement.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_PUBLISHER_ID}`;
    document.head.appendChild(scriptElement);
  }, []);

  return null;
}
