import { z } from "zod";
import type { QrMenu, QrOrderLine } from "./types";

export const MAX_SANDWICHES_PER_ORDER = 10;
export const MAX_DRINK_QTY = 10;

export const qrOrderInputSchema = z.object({
  /** QR kodundaki anahtar (restoran dışından rastgele erişimi zorlaştırır) */
  key: z.string().trim().max(100).optional(),
  /** Telefonda saklanan anonim cihaz kimliği */
  deviceId: z.string().trim().min(8).max(100),
  /** Çift gönderimde ikinci sipariş oluşmasın */
  idempotencyKey: z.string().trim().min(8).max(100),
  customerName: z
    .string()
    .trim()
    .min(2, "Lütfen adınızı yazın.")
    .max(30, "Ad en fazla 30 karakter olabilir."),
  sandwiches: z
    .array(
      z.object({
        menuId: z.string().min(1).max(40),
        ingredientIds: z.array(z.string().min(1).max(60)).min(1, "Her sandviç için en az bir malzeme seçin.").max(60),
        note: z.string().trim().max(200, "Not en fazla 200 karakter olabilir.").optional().or(z.literal("")),
      }),
    )
    .min(1, "En az bir sandviç ekleyin.")
    .max(MAX_SANDWICHES_PER_ORDER, `Bir siparişte en fazla ${MAX_SANDWICHES_PER_ORDER} sandviç olabilir.`),
  drinks: z
    .array(
      z.object({
        productId: z.string().min(1).max(80),
        quantity: z.number().int().min(1).max(MAX_DRINK_QTY),
      }),
    )
    .max(20)
    .default([]),
});

export type QrOrderInput = z.infer<typeof qrOrderInputSchema>;

/**
 * İstemciden gelen fiyat ve isimlere güvenmez: menü ve fiyatları sunucudaki
 * veritabanından okur, sipariş satırlarını burada oluşturur.
 */
export function buildQrOrder(
  input: QrOrderInput,
  menu: QrMenu,
): { ok: true; lines: QrOrderLine[]; total: number } | { ok: false; message: string } {
  const lines: QrOrderLine[] = [];

  for (const s of input.sandwiches) {
    const m = menu.menus.find((x) => x.id === s.menuId);
    if (!m) return { ok: false, message: "Menü güncellendi. Sayfayı yenileyip tekrar deneyin." };

    const unique = Array.from(new Set(s.ingredientIds));
    const names: string[] = [];
    for (const id of unique) {
      const ing = m.ingredients.find((i) => i.id === id);
      if (!ing) {
        return {
          ok: false,
          message: "Seçtiğiniz malzemelerden biri şu an mevcut değil. Sepetinizi kontrol edin.",
        };
      }
      names.push(ing.name);
    }
    // Mutfakta menüdeki sırayla okunsun
    names.sort(
      (a, b) =>
        m.ingredients.findIndex((i) => i.name === a) - m.ingredients.findIndex((i) => i.name === b),
    );

    lines.push({
      kind: "sandwich",
      name: m.title,
      quantity: 1,
      unitPrice: m.price,
      lineTotal: m.price,
      ingredients: names,
      includedTea: m.includedTea,
      note: s.note?.trim() ? s.note.trim() : null,
    });
  }

  const seenDrinks = new Set<string>();
  for (const d of input.drinks) {
    if (seenDrinks.has(d.productId)) {
      return { ok: false, message: "Aynı içecek iki kez eklenmiş. Sepetinizi kontrol edin." };
    }
    seenDrinks.add(d.productId);
    const p = menu.drinks.find((x) => x.id === d.productId);
    if (!p) return { ok: false, message: "İçeceklerden biri şu an mevcut değil. Sepetinizi kontrol edin." };
    lines.push({
      kind: "drink",
      name: p.name,
      quantity: d.quantity,
      unitPrice: p.price,
      lineTotal: Math.round(p.price * d.quantity * 100) / 100,
    });
  }

  const total = Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;
  return { ok: true, lines, total };
}

/** QR anahtarı kontrolü: canlıda QR_ORDER_KEY zorunlu, geliştirmede boş olabilir */
export function isValidQrKey(key: string | undefined): boolean {
  const expected = process.env.QR_ORDER_KEY?.trim();
  if (!expected) return process.env.NODE_ENV !== "production";
  return key === expected;
}
