"use client";

import { useEffect, useState } from "react";
import AdSlot from "@/components/ads/ad-slot";
import { ADSENSE_SLOT_BANNER } from "@/lib/ads-config";

const BANNER_QUERY = "(max-width: 1399.98px)";

export default function BottomBannerAd() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(window.matchMedia(BANNER_QUERY).matches);
  }, []);

  if (!visible) {
    return null;
  }

  return (
    <div className="flex w-full justify-center px-0 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-4">
      <AdSlot slot={ADSENSE_SLOT_BANNER} width={320} height={100} />
    </div>
  );
}
