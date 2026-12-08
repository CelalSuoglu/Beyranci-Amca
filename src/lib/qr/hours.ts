import type { StoreStatus } from "@/lib/store/hours";

/**
 * Restoran içi (QR) sipariş durumu.
 * Sandviç siparişi her saat açıktır: paket sipariş saatlerine ve
 * paket siparişi "durdur" anahtarına bağlı değildir.
 * (İleride restoran içi için ayrı bir aç/kapa anahtarı buraya eklenebilir.)
 */
export function getInStoreStatus(): StoreStatus {
  return {
    open: true,
    reason: null,
    message: "Siparişler açık",
    lastOrderAt: null,
    nextOpenLabel: null,
  };
}
