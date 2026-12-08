import type { Metadata, Viewport } from "next";
import { getQrMenu } from "@/lib/qr/menu";
import { getStoreStatus } from "@/lib/store/hours";
import { getStoreSettings } from "@/lib/store/server";
import { SandvicOrder } from "@/components/qr/SandvicOrder";
import type { QrMenu } from "@/lib/qr/types";

export const metadata: Metadata = {
  title: "Sandviç Siparişi",
  description: "Beyrancı Amca restoran içi QR sipariş",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0c0a09",
  width: "device-width",
  initialScale: 1,
};

export const dynamic = "force-dynamic";

export default async function SandvicPage({
  searchParams,
}: {
  searchParams: Promise<{ k?: string }>;
}) {
  const { k } = await searchParams;

  let menu: QrMenu | null = null;
  try {
    menu = await getQrMenu();
  } catch {
    menu = null;
  }

  const settings = await getStoreSettings();
  const store = getStoreStatus({ ...settings, last_order_minutes: 0 });

  return (
    <SandvicOrder
      menu={menu}
      qrKey={typeof k === "string" ? k.slice(0, 100) : ""}
      storeOpen={store.open}
      storeMessage={store.message}
    />
  );
}
