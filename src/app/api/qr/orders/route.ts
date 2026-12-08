import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getQrMenu } from "@/lib/qr/menu";
import { buildQrOrder, isValidQrKey, qrOrderInputSchema } from "@/lib/qr/order";
import { formatDailyNumber } from "@/lib/qr/types";
import { getStoreStatus } from "@/lib/store/hours";
import { getStoreSettings } from "@/lib/store/server";
import { notifyStaffNewOrder } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bir cihazın açık siparişi varken yenisini engelle (sahte/çift sipariş koruması) */
const OPEN_STATUSES = ["new", "preparing", "ready"] as const;
const OPEN_ORDER_WINDOW_MS = 3 * 3600 * 1000;

const RETURN_FIELDS = "id, tracking_token, daily_number, total, status";

type Row = { id: string; tracking_token: string; daily_number: number | null; total: number | string; status: string };

function ok(row: Row, status = 201, existing = false) {
  return NextResponse.json(
    {
      ok: true,
      existing,
      token: row.tracking_token,
      number: formatDailyNumber(row.daily_number),
      total: Number(row.total),
    },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const parsed = qrOrderInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Sipariş bilgileri geçersiz.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const input = parsed.data;

  if (!isValidQrKey(input.key)) {
    return NextResponse.json(
      { error: "Bu bağlantı geçersiz. Lütfen restorandaki QR kodu yeniden okutun." },
      { status: 403 },
    );
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return NextResponse.json({ error: "Sistem şu an kullanılamıyor. Lütfen kasaya başvurun." }, { status: 503 });
  }

  // Aynı gönderim tekrar geldiyse ilk siparişi döndür
  const { data: same } = await admin
    .from("orders")
    .select(RETURN_FIELDS)
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (same) return ok(same as Row, 200, true);

  // Restoran açık mı? (çalışma saatleri + mutfaktaki "siparişleri durdur")
  const settings = await getStoreSettings();
  const store = getStoreStatus({ ...settings, last_order_minutes: 0 });
  if (!store.open) {
    return NextResponse.json({ error: store.message, storeClosed: true }, { status: 409 });
  }

  // Bu telefondan açık bir sipariş var mı?
  const since = new Date(Date.now() - OPEN_ORDER_WINDOW_MS).toISOString();
  const { data: open } = await admin
    .from("orders")
    .select(RETURN_FIELDS)
    .eq("client_device_id", input.deviceId)
    .in("status", OPEN_STATUSES as unknown as string[])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open) {
    return NextResponse.json(
      {
        error: "Hazırlanmakta olan bir siparişiniz var. Teslim aldıktan sonra yeni sipariş verebilirsiniz.",
        openOrder: { token: (open as Row).tracking_token, number: formatDailyNumber((open as Row).daily_number) },
      },
      { status: 409 },
    );
  }

  let menu;
  try {
    menu = await getQrMenu();
  } catch {
    return NextResponse.json({ error: "Menü şu an yüklenemedi. Lütfen tekrar deneyin." }, { status: 503 });
  }

  const built = buildQrOrder(input, menu);
  if (!built.ok) return NextResponse.json({ error: built.message }, { status: 400 });

  const customerName = input.customerName.replace(/\s+/g, " ").trim();
  const { data, error } = await admin
    .from("orders")
    .insert({
      channel: "qr",
      customer_name: customerName,
      phone: null,
      address: null,
      payment_method: null,
      note: null,
      items: built.lines,
      subtotal: built.total,
      total: built.total,
      status: "new",
      payment_status: "unpaid",
      idempotency_key: input.idempotencyKey,
      client_device_id: input.deviceId,
    })
    .select(RETURN_FIELDS)
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      const { data: dup } = await admin
        .from("orders")
        .select(RETURN_FIELDS)
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (dup) return ok(dup as Row, 200, true);
    }
    console.error("[qr-orders] insert failed", error?.code ?? "unknown");
    return NextResponse.json(
      { error: "Sipariş şu an gönderilemedi. Lütfen tekrar deneyin veya kasaya başvurun." },
      { status: 503 },
    );
  }

  const row = data as Row;
  await Promise.allSettled([
    notifyStaffNewOrder({
      id: row.id,
      order_number: `${formatDailyNumber(row.daily_number)} · ${customerName}`,
      total: Number(row.total),
      customer_name: customerName,
    }),
  ]);

  return ok(row, 201);
}
