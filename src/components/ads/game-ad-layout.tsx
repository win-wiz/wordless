import BottomBannerAd from "@/components/ads/bottom-banner-ad";
import SidebarAd from "@/components/ads/sidebar-ad";

export default function GameAdLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <div className="flex w-full items-start justify-center gap-6">
        <SidebarAd className="shrink-0" />
        <div className="flex min-w-0 flex-1 justify-center">{children}</div>
        <SidebarAd className="shrink-0" />
      </div>
      <BottomBannerAd />
    </>
  );
}
