import type { OrderStatus, PaymentMethod } from "./constants";
import type { GarlicLevel, SpiceLevel } from "./spice";

export type OrderItemRecord = {
  productId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  spiceLevel?: SpiceLevel | null;
  garlicLevel?: GarlicLevel | null;
  /** Restoran içi (QR/kiosk) siparişlerde */
  kind?: "sandwich" | "drink";
  ingredients?: string[];
  includedTea?: number;
  note?: string | null;
};

/** Siparişin geldiği kanal: paket servis, masadan QR, ileride kiosk ve kasa */
export type OrderChannel = "delivery" | "qr" | "kiosk" | "pos";

export type OrderRecord = {
  id: string;
  order_number: string;
  customer_name: string;
  phone: string;
  address: string;
  note: string | null;
  payment_method: PaymentMethod;
  items: OrderItemRecord[];
  subtotal: number;
  total: number;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
  cash_change_for: number | null;
  wants_cutlery: boolean;
  eta_at: string | null;
  cancel_reason: string | null;
  channel: OrderChannel;
  daily_number: number | null;
};
