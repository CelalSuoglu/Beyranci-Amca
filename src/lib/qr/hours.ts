import { getStoreStatus } from "@/lib/store/hours";

type StoreSettingsInput = Parameters<typeof getStoreStatus>[0];

/**
 * Restoran içi (QR) sipariş durumu.
 * Paket siparişten bağımsızdır: paket siparişi "durdur" anahtarı restoran içini kapatmaz,
 * yalnızca restoranın çalışma saatlerine bakılır. Mesajlar restoran içi müşteriye göre yazılır.
 */
export function getInStoreStatus(settings: StoreSettingsInput) {
  const status = getStoreStatus({ ...settings, orders_enabled: true, last_order_minutes: 0 });
  if (status.open) return status;
  return {
    ...status,
    message: status.nextOpenLabel
      ? `Şu an kapalıyız. ${status.nextOpenLabel}'da siparişe açılıyoruz.`
      : "Şu an sipariş alamıyoruz. Lütfen kasaya başvurun.",
  };
}
