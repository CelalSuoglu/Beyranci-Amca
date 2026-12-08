import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDailyNumber, type QrOrderLine, type QrOrderView } from "@/lib/qr/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Müşterinin kendi sipariş durumu: yalnızca tahmin edilemez takip anahtarıyla */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(token)) {
    return NextResponse.json({ error: "Geçersiz bağlantı." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("orders")
    .select("daily_number, customer_name, status, cancel_reason, total, created_at, items, channel")
    .eq("tracking_token", token)
    .maybeSingle();

  if (!data || data.channel !== "qr") {
    return NextResponse.json({ error: "Sipariş bulunamadı." }, { status: 404 });
  }

  const raw = String(data.status);
  const status: QrOrderView["status"] =
    raw === "cancelled" ? "cancelled" : raw === "completed" ? "completed" : raw === "ready" ? "ready" : raw === "new" ? "new" : "preparing";

  const view: QrOrderView = {
    number: formatDailyNumber(data.daily_number as number | null),
    customerName: String(data.customer_name),
    status,
    cancelReason: (data.cancel_reason as string | null) ?? null,
    total: Number(data.total),
    createdAt: String(data.created_at),
    items: Array.isArray(data.items) ? (data.items as QrOrderLine[]) : [],
  };

  return NextResponse.json({ order: view }, { headers: { "Cache-Control": "no-store" } });
}
