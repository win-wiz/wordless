"use client";

import { useEffect, useRef, useState } from "react";
import { ADSENSE_PUBLISHER_ID, canServeAds } from "@/lib/ads-config";
import { cn } from "@/lib/utils";

declare global {
  interface Window {
    adsbygoogle?: Record<string, unknown>[];
  }
}

type AdSlotProps = {
  slot: string | null;
  width: number;
  height: number;
  className?: string;
};

function AdPlaceholder({
  width,
  height,
  className,
}: {
  width: number;
  height: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-center border-2 border-dashed border-violet-300 bg-violet-50/50 text-xs font-medium text-violet-400",
        className,
      )}
      style={{ width, height }}
    >
      Ad {width}x{height}
    </div>
  );
}

export default function AdSlot({ slot, width, height, className }: AdSlotProps) {
  const pushedRef = useRef(false);
  const [servable, setServable] = useState<boolean | null>(null);

  useEffect(() => {
    setServable(canServeAds());
  }, []);

  useEffect(() => {
    if (!servable || !slot || pushedRef.current) {
      return;
    }

    try {
      (window.adsbygoogle = window.adsbygoogle ?? []).push({});
      pushedRef.current = true;
    } catch (error) {
      console.error("Failed to push AdSense slot:", error);
    }
  }, [servable, slot]);

  if (process.env.NODE_ENV !== "production") {
    return <AdPlaceholder width={width} height={height} className={className} />;
  }

  if (!slot) {
    return null;
  }

  return (
    <div className={className} style={{ width, height }}>
      {servable === true ? (
        <ins
          className="adsbygoogle"
          style={{ display: "block", width, height }}
          data-ad-client={ADSENSE_PUBLISHER_ID}
          data-ad-slot={slot}
        />
      ) : null}
      {servable === false ? (
        <AdPlaceholder width={width} height={height} />
      ) : null}
    </div>
  );
}
