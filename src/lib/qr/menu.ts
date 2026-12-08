import { createAdminClient } from "@/lib/supabase/admin";
import type { QrMenu } from "./types";

/**
 * Sandviç menüleri, malzemeler ve içecekler. Her istekte taze okunur:
 * yönetimden bir malzeme "bugün yok" yapılırsa müşteri ekranına hemen yansır.
 */
export async function getQrMenu(): Promise<QrMenu> {
  const admin = createAdminClient();
  const [menusRes, ingRes, drinksRes] = await Promise.all([
    admin
      .from("sandwich_menus")
      .select("id, title, description, price, included_tea, sort_order")
      .eq("is_active", true)
      .order("sort_order"),
    admin
      .from("sandwich_ingredients")
      .select("id, menu_id, group_name, name, sort_order")
      .eq("is_active", true)
      .order("sort_order"),
    admin
      .from("products")
      .select("id, name, price, sort_order")
      .eq("category_id", "icecekler")
      .eq("is_active", true)
      .order("sort_order"),
  ]);

  if (menusRes.error || ingRes.error || drinksRes.error) {
    throw new Error("QR menüsü okunamadı.");
  }

  return {
    menus: (menusRes.data ?? []).map((m) => ({
      id: String(m.id),
      title: String(m.title),
      description: (m.description as string | null) ?? null,
      price: Number(m.price),
      includedTea: Number(m.included_tea),
      ingredients: (ingRes.data ?? [])
        .filter((i) => i.menu_id === m.id)
        .map((i) => ({
          id: String(i.id),
          name: String(i.name),
          group: (i.group_name as string | null) ?? null,
        })),
    })),
    drinks: (drinksRes.data ?? []).map((d) => ({
      id: String(d.id),
      name: String(d.name),
      price: Number(d.price),
    })),
  };
}
