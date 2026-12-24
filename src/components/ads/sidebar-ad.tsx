"use client";

import { useEffect, useState } from "react";
import AdSlot from "@/components/ads/ad-slot";
import { ADSENSE_SLOT_SIDEBAR } from "@/lib/ads-config";

const SIDEBAR_QUERY = "(min-width: 1400px)";
const SIDEBAR_SIZE = { width: 160, height: 600 } as const;

export default function SidebarAd({ className }: { className?: string }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(window.matchMedia(SIDEBAR_QUERY).matches);
  }, []);

  if (!visible) {
    return null;
  }

  return (
    <AdSlot
      slot={ADSENSE_SLOT_SIDEBAR}
      width={SIDEBAR_SIZE.width}
      height={SIDEBAR_SIZE.height}
      className={className}
    />
  );
}
