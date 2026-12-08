/** Restoran içi QR sipariş — istemci ve sunucu ortak tipleri (gizli bilgi içermez) */

export type QrIngredient = { id: string; name: string; group: string | null };

export type QrSandwichMenu = {
  id: string;
  title: string;
  description: string | null;
  price: number;
  includedTea: number;
  ingredients: QrIngredient[];
};

export type QrDrink = { id: string; name: string; price: number };

export type QrMenu = { menus: QrSandwichMenu[]; drinks: QrDrink[] };

/** Müşteriye gösterilen sipariş durumu */
export type QrOrderView = {
  number: string;
  customerName: string;
  status: "new" | "preparing" | "ready" | "completed" | "cancelled";
  cancelReason: string | null;
  total: number;
  createdAt: string;
  items: QrOrderLine[];
};

export type QrOrderLine = {
  kind: "sandwich" | "drink";
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  ingredients?: string[];
  includedTea?: number;
  note?: string | null;
};

/** #7 → "#007" */
export function formatDailyNumber(n: number | null | undefined): string {
  if (!n || n < 1) return "#—";
  return `#${String(n).padStart(3, "0")}`;
}
