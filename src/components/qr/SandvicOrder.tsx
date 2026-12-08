"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTry } from "@/lib/orders/format";
import type { QrMenu, QrOrderView, QrSandwichMenu } from "@/lib/qr/types";
import { cn } from "@/lib/utils";

type CartSandwich = { uid: string; menuId: string; ingredientIds: string[]; note: string };
type ActiveOrder = { token: string; number: string };
type Screen = "menu" | "builder" | "cart" | "status";

const DEVICE_KEY = "ba_qr_device";
const ACTIVE_KEY = "ba_qr_active";
const CART_KEY = "ba_qr_cart";
const NAME_KEY = "ba_qr_name";
const POLL_MS = 4000;

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // gizli sekme vb. — oturum içinde değişkenlerle devam eder
  }
}

/* ---------- "Hazır" bildirimi: titreşim + kısa melodi ---------- */
let audioCtx: AudioContext | null = null;
function primeAudio() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") void audioCtx.resume();
  } catch {
    audioCtx = null;
  }
}
function playReady() {
  try {
    navigator.vibrate?.([300, 150, 300, 150, 500]);
  } catch {
    // titreşim yoksa geç
  }
  if (!audioCtx) return;
  const notes = [784, 988, 1175];
  notes.forEach((freq, i) => {
    const ctx = audioCtx as AudioContext;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const t = ctx.currentTime + i * 0.22;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  });
}

export function SandvicOrder({
  menu,
  qrKey,
  storeOpen,
  storeMessage,
}: {
  menu: QrMenu | null;
  qrKey: string;
  storeOpen: boolean;
  storeMessage: string;
}) {
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<Screen>("menu");
  const [deviceId, setDeviceId] = useState("");
  const [cart, setCart] = useState<CartSandwich[]>([]);
  const [drinks, setDrinks] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [builder, setBuilder] = useState<{ menuId: string; selected: string[]; note: string; editUid: string | null } | null>(null);
  const [active, setActive] = useState<ActiveOrder | null>(null);
  const [order, setOrder] = useState<QrOrderView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idemRef = useRef<string>("");
  const lastStatus = useRef<string | null>(null);

  /* Cihaz kimliği, açık sipariş ve yarım kalmış sepet */
  useEffect(() => {
    let id = "";
    try {
      id = window.localStorage.getItem(DEVICE_KEY) ?? "";
      if (!id) {
        id = uid();
        window.localStorage.setItem(DEVICE_KEY, id);
      }
    } catch {
      id = uid();
    }
    setDeviceId(id);
    const saved = readJson<ActiveOrder | null>(ACTIVE_KEY, null);
    if (saved?.token) {
      setActive(saved);
      setScreen("status");
    }
    const savedCart = readJson<{ cart: CartSandwich[]; drinks: Record<string, number> } | null>(CART_KEY, null);
    if (savedCart) {
      setCart(Array.isArray(savedCart.cart) ? savedCart.cart : []);
      setDrinks(savedCart.drinks ?? {});
    }
    try {
      setName(window.localStorage.getItem(NAME_KEY) ?? "");
    } catch {
      // yok say
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    writeJson(CART_KEY, cart.length || Object.keys(drinks).length ? { cart, drinks } : null);
  }, [cart, drinks, ready]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen]);

  const menuById = useMemo(() => new Map((menu?.menus ?? []).map((m) => [m.id, m])), [menu]);
  const drinkById = useMemo(() => new Map((menu?.drinks ?? []).map((d) => [d.id, d])), [menu]);

  /* Menü değiştiyse sepette artık olmayan malzemeleri ayıkla */
  useEffect(() => {
    if (!ready || !menu) return;
    setCart((prev) =>
      prev
        .map((s) => {
          const m = menuById.get(s.menuId);
          if (!m) return null;
          const ids = s.ingredientIds.filter((id) => m.ingredients.some((i) => i.id === id));
          return ids.length ? { ...s, ingredientIds: ids } : null;
        })
        .filter((s): s is CartSandwich => s !== null),
    );
    setDrinks((prev) => Object.fromEntries(Object.entries(prev).filter(([id, q]) => drinkById.has(id) && q > 0)));
  }, [ready, menu, menuById, drinkById]);

  const sandwichTotal = cart.reduce((sum, s) => sum + (menuById.get(s.menuId)?.price ?? 0), 0);
  const drinkTotal = Object.entries(drinks).reduce((sum, [id, q]) => sum + (drinkById.get(id)?.price ?? 0) * q, 0);
  const total = sandwichTotal + drinkTotal;
  const includedTea = cart.reduce((sum, s) => sum + (menuById.get(s.menuId)?.includedTea ?? 0), 0);
  const itemCount = cart.length + Object.values(drinks).reduce((a, b) => a + b, 0);

  /* ---------- Sipariş durumu takibi ---------- */
  const fetchStatus = useCallback(async (token: string) => {
    try {
      const res = await fetch(`/api/qr/orders/${token}`, { cache: "no-store" });
      if (res.status === 404) {
        writeJson(ACTIVE_KEY, null);
        setActive(null);
        setOrder(null);
        setScreen("menu");
        return;
      }
      if (!res.ok) return;
      const body = (await res.json()) as { order: QrOrderView };
      setOrder(body.order);
      if (body.order.status === "ready" && lastStatus.current && lastStatus.current !== "ready") {
        playReady();
      }
      lastStatus.current = body.order.status;
    } catch {
      // bağlantı geçici koptu; bir sonraki denemede güncellenir
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void fetchStatus(active.token);
    const t = window.setInterval(() => void fetchStatus(active.token), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchStatus(active.token);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, fetchStatus]);

  useEffect(() => {
    if (!order) return;
    document.title = order.status === "ready" ? `${order.number} HAZIR` : `Sipariş ${order.number}`;
  }, [order]);

  /* ---------- İşlemler ---------- */
  function openBuilder(m: QrSandwichMenu, existing?: CartSandwich) {
    setError(null);
    setBuilder({
      menuId: m.id,
      selected: existing ? [...existing.ingredientIds] : [],
      note: existing?.note ?? "",
      editUid: existing?.uid ?? null,
    });
    setScreen("builder");
  }

  function toggleIngredient(id: string) {
    setBuilder((b) =>
      b ? { ...b, selected: b.selected.includes(id) ? b.selected.filter((x) => x !== id) : [...b.selected, id] } : b,
    );
  }

  function saveSandwich() {
    if (!builder || builder.selected.length === 0) return;
    const item: CartSandwich = {
      uid: builder.editUid ?? uid(),
      menuId: builder.menuId,
      ingredientIds: builder.selected,
      note: builder.note.trim().slice(0, 200),
    };
    setCart((prev) =>
      builder.editUid ? prev.map((s) => (s.uid === builder.editUid ? item : s)) : [...prev, item].slice(0, 10),
    );
    setBuilder(null);
    setScreen("cart");
  }

  function setDrinkQty(id: string, q: number) {
    setDrinks((prev) => {
      const next = { ...prev };
      if (q <= 0) delete next[id];
      else next[id] = Math.min(q, 10);
      return next;
    });
  }

  async function submit() {
    if (submitting) return;
    setError(null);
    const trimmed = name.replace(/\s+/g, " ").trim();
    if (trimmed.length < 2) {
      setError("Siparişinizi çağırabilmemiz için adınızı yazın.");
      return;
    }
    if (cart.length === 0) {
      setError("En az bir sandviç ekleyin.");
      return;
    }
    primeAudio();
    if (!idemRef.current) idemRef.current = uid();
    setSubmitting(true);
    try {
      const res = await fetch("/api/qr/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: qrKey || undefined,
          deviceId,
          idempotencyKey: idemRef.current,
          customerName: trimmed,
          sandwiches: cart.map((s) => ({ menuId: s.menuId, ingredientIds: s.ingredientIds, note: s.note })),
          drinks: Object.entries(drinks).map(([productId, quantity]) => ({ productId, quantity })),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        token?: string;
        number?: string;
        error?: string;
        openOrder?: ActiveOrder;
      } | null;

      if (res.ok && body?.token && body.number) {
        const a = { token: body.token, number: body.number };
        writeJson(ACTIVE_KEY, a);
        writeJson(CART_KEY, null);
        try {
          window.localStorage.setItem(NAME_KEY, trimmed);
        } catch {
          // yok say
        }
        idemRef.current = "";
        lastStatus.current = "new";
        setCart([]);
        setDrinks({});
        setOrder(null);
        setActive(a);
        setScreen("status");
        return;
      }
      if (res.status === 409 && body?.openOrder) {
        writeJson(ACTIVE_KEY, body.openOrder);
        setActive(body.openOrder);
        setScreen("status");
        return;
      }
      // Sunucu reddettiyse aynı anahtarla tekrar gönderilmesin, kullanıcı düzeltip yeniden göndersin
      if (res.status >= 400 && res.status < 500) idemRef.current = "";
      setError(body?.error ?? "Sipariş gönderilemedi. Lütfen tekrar deneyin.");
    } catch {
      setError("Bağlantı kesildi. İnternetinizi kontrol edip tekrar deneyin.");
    } finally {
      setSubmitting(false);
    }
  }

  function newOrder() {
    writeJson(ACTIVE_KEY, null);
    setActive(null);
    setOrder(null);
    lastStatus.current = null;
    setScreen("menu");
  }

  /* ---------- Görünüm ---------- */
  if (!menu || menu.menus.length === 0) {
    return (
      <Shell>
        <div className="mt-16 rounded-2xl border border-white/10 bg-[var(--surface)] p-6 text-center">
          <p className="text-lg font-semibold">Menü şu an yüklenemedi</p>
          <p className="mt-2 text-[var(--foreground-muted)]">Lütfen birazdan tekrar deneyin veya kasaya başvurun.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 min-h-12 rounded-full bg-[var(--accent)] px-6 font-semibold text-[var(--accent-foreground)]"
          >
            Yenile
          </button>
        </div>
      </Shell>
    );
  }

  if (!ready) {
    return (
      <Shell>
        <p className="mt-16 text-center text-[var(--foreground-muted)]">Yükleniyor…</p>
      </Shell>
    );
  }

  /* ----- Sipariş durumu ----- */
  if (screen === "status" && active) {
    const st = order?.status ?? "new";
    const steps: { key: string; label: string }[] = [
      { key: "new", label: "Alındı" },
      { key: "preparing", label: "Hazırlanıyor" },
      { key: "ready", label: "Hazır" },
    ];
    const stepIndex = st === "new" ? 0 : st === "preparing" ? 1 : 2;
    const isReady = st === "ready";

    return (
      <Shell>
        <div
          className={cn(
            "mt-6 rounded-3xl border p-6 text-center transition-colors",
            isReady
              ? "border-emerald-400/60 bg-emerald-500/15"
              : st === "cancelled"
                ? "border-red-400/40 bg-red-950/30"
                : "border-[#d4af37]/35 bg-[var(--surface)]",
          )}
          role="status"
          aria-live="polite"
        >
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-[var(--foreground-muted)]">Sipariş numaranız</p>
          <p
            className={cn(
              "mt-2 font-[family-name:var(--font-display)] text-7xl font-bold tabular-nums tracking-tight",
              isReady ? "text-emerald-300" : "text-[#e8c76a]",
            )}
          >
            {active.number}
          </p>
          {order ? <p className="mt-1 text-lg">{order.customerName}</p> : null}

          {st === "cancelled" ? (
            <div className="mt-5">
              <p className="text-xl font-semibold text-[#fecaca]">Siparişiniz iptal edildi</p>
              {order?.cancelReason ? <p className="mt-1 text-[var(--foreground-muted)]">{order.cancelReason}</p> : null}
              <p className="mt-2 text-sm text-[var(--foreground-muted)]">Bir sorun olduğunu düşünüyorsanız kasaya başvurun.</p>
            </div>
          ) : st === "completed" ? (
            <p className="mt-5 text-xl font-semibold">Afiyet olsun!</p>
          ) : isReady ? (
            <div className="mt-5">
              <p className="text-2xl font-bold text-emerald-200">Siparişiniz hazır!</p>
              <p className="mt-1 text-lg">Numaranızla tezgâhtan alabilirsiniz.</p>
            </div>
          ) : (
            <>
              <ol className="mx-auto mt-6 flex max-w-xs items-center justify-between gap-2" aria-label="Sipariş durumu">
                {steps.map((s, i) => (
                  <li key={s.key} className="flex flex-1 flex-col items-center gap-2">
                    <span
                      className={cn(
                        "flex h-9 w-9 items-center justify-center rounded-full border text-sm font-bold",
                        i <= stepIndex ? "border-[#d4af37] bg-[#d4af37] text-black" : "border-white/20 text-[var(--foreground-muted)]",
                        i === stepIndex && "animate-pulse",
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className={cn("text-xs", i <= stepIndex ? "text-[var(--foreground)]" : "text-[var(--foreground-muted)]")}>
                      {s.label}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-6 text-[var(--foreground-muted)]">
                Bu sayfayı açık tutun. Siparişiniz hazır olunca telefonunuz titreyecek ve numaranız yeşile dönecek.
              </p>
            </>
          )}
        </div>

        {order ? (
          <section className="mt-6 rounded-2xl border border-white/[0.08] bg-[var(--surface)] p-5">
            <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#d4af37]/90">Siparişiniz</h2>
            <ul className="mt-3 space-y-3">
              {order.items.map((it, i) => (
                <li key={i} className="text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="font-medium">
                      {it.quantity > 1 ? `${it.quantity}× ` : ""}
                      {it.name}
                    </span>
                    <span className="tabular-nums text-[var(--foreground-muted)]">{formatTry(it.lineTotal)}</span>
                  </div>
                  {it.ingredients?.length ? (
                    <p className="mt-0.5 text-[var(--foreground-muted)]">{it.ingredients.join(", ")}</p>
                  ) : null}
                  {it.includedTea ? <p className="text-[var(--foreground-muted)]">+ {it.includedTea} çay (dahil)</p> : null}
                  {it.note ? <p className="text-[var(--foreground-muted)]">Not: {it.note}</p> : null}
                </li>
              ))}
            </ul>
            <p className="mt-4 flex justify-between border-t border-white/[0.08] pt-3 font-semibold">
              <span>Toplam</span>
              <span className="tabular-nums text-[#e8c76a]">{formatTry(order.total)}</span>
            </p>
            <p className="mt-1 text-xs text-[var(--foreground-muted)]">Ödeme kasada yapılır.</p>
          </section>
        ) : null}

        {st === "completed" || st === "cancelled" ? (
          <button
            type="button"
            onClick={newOrder}
            className="mt-6 min-h-14 w-full rounded-full bg-[var(--accent)] text-lg font-semibold text-[var(--accent-foreground)]"
          >
            Yeni sipariş ver
          </button>
        ) : null}
      </Shell>
    );
  }

  /* ----- Malzeme seçimi ----- */
  if (screen === "builder" && builder) {
    const m = menuById.get(builder.menuId);
    if (!m) {
      return (
        <Shell onBack={() => { setBuilder(null); setScreen("menu"); }} title="Menü güncellendi">
          <p className="mt-8 text-center text-[var(--foreground-muted)]">Bu menü şu an mevcut değil.</p>
        </Shell>
      );
    }
    const groups: { name: string | null; items: QrSandwichMenu["ingredients"] }[] = [];
    for (const ing of m.ingredients) {
      const g = groups.find((x) => x.name === ing.group);
      if (g) g.items.push(ing);
      else groups.push({ name: ing.group, items: [ing] });
    }
    return (
      <Shell
        onBack={() => {
          setBuilder(null);
          setScreen(cart.length ? "cart" : "menu");
        }}
        title={m.title}
      >
        <p className="mt-2 text-[var(--foreground-muted)]">
          İstediğin malzemelere dokun. {formatTry(m.price)} · {m.includedTea} çay dahil
        </p>

        {groups.map((g) => (
          <section key={g.name ?? "all"} className="mt-6">
            {g.name ? (
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-[#d4af37]/90">{g.name}</h2>
            ) : null}
            <div className="grid grid-cols-2 gap-2.5">
              {g.items.map((ing) => {
                const on = builder.selected.includes(ing.id);
                return (
                  <button
                    key={ing.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleIngredient(ing.id)}
                    className={cn(
                      "flex min-h-14 items-center gap-2.5 rounded-xl border px-3 text-left text-[15px] font-medium transition-colors",
                      on
                        ? "border-[#d4af37] bg-[#d4af37]/15 text-[#fde68a]"
                        : "border-white/12 bg-[var(--surface)] text-[var(--foreground)]",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-sm",
                        on ? "border-[#d4af37] bg-[#d4af37] text-black" : "border-white/25",
                      )}
                      aria-hidden
                    >
                      {on ? "✓" : ""}
                    </span>
                    {ing.name}
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        <label className="mt-7 block">
          <span className="text-sm font-medium">Mutfağa notun (isteğe bağlı)</span>
          <textarea
            value={builder.note}
            onChange={(e) => setBuilder({ ...builder, note: e.target.value.slice(0, 200) })}
            rows={2}
            placeholder="Örn. az kızarsın, ikiye bölünsün"
            className="mt-2 w-full rounded-xl border border-white/12 bg-[var(--surface)] px-3 py-3 text-base outline-none focus:border-[#d4af37]"
          />
        </label>

        <BottomBar>
          <button
            type="button"
            disabled={builder.selected.length === 0}
            onClick={saveSandwich}
            className="min-h-14 w-full rounded-full bg-[var(--accent)] text-lg font-semibold text-[var(--accent-foreground)] disabled:opacity-40"
          >
            {builder.selected.length === 0
              ? "Malzeme seç"
              : `${builder.editUid ? "Kaydet" : "Sepete ekle"} · ${builder.selected.length} malzeme`}
          </button>
        </BottomBar>
      </Shell>
    );
  }

  /* ----- Sepet ----- */
  if (screen === "cart") {
    return (
      <Shell onBack={() => setScreen("menu")} title="Sepetim">
        {!storeOpen ? <ClosedNote message={storeMessage} /> : null}

        {cart.length === 0 ? (
          <p className="mt-8 text-center text-[var(--foreground-muted)]">Sepetinde sandviç yok.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {cart.map((s, i) => {
              const m = menuById.get(s.menuId);
              if (!m) return null;
              const names = m.ingredients.filter((x) => s.ingredientIds.includes(x.id)).map((x) => x.name);
              return (
                <li key={s.uid} className="rounded-2xl border border-white/[0.08] bg-[var(--surface)] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-semibold">
                      {i + 1}. {m.title}
                    </p>
                    <p className="tabular-nums text-[#e8c76a]">{formatTry(m.price)}</p>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--foreground-muted)]">{names.join(", ")}</p>
                  <p className="mt-1 text-sm text-[var(--foreground-muted)]">+ {m.includedTea} çay dahil</p>
                  {s.note ? <p className="mt-1 text-sm">Not: {s.note}</p> : null}
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => openBuilder(m, s)}
                      className="min-h-10 rounded-full border border-white/15 px-4 text-sm"
                    >
                      Düzenle
                    </button>
                    <button
                      type="button"
                      onClick={() => setCart((prev) => prev.filter((x) => x.uid !== s.uid))}
                      className="min-h-10 rounded-full border border-red-400/30 px-4 text-sm text-[#fecaca]"
                    >
                      Kaldır
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <button
          type="button"
          onClick={() => setScreen("menu")}
          className="mt-3 min-h-12 w-full rounded-2xl border border-dashed border-[#d4af37]/50 text-[#fde68a]"
        >
          + Bir sandviç daha ekle
        </button>

        {menu.drinks.length ? (
          <section className="mt-8">
            <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#d4af37]/90">İçecek ekle</h2>
            <p className="mt-1 text-sm text-[var(--foreground-muted)]">
              {includedTea > 0
                ? `Sandviçlerinle ${includedTea} çay zaten dahil. Ek içecekler ücretlidir.`
                : "İçecekler ücretlidir."}
            </p>
            <ul className="mt-3 divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-[var(--surface)]">
              {menu.drinks.map((d) => {
                const q = drinks[d.id] ?? 0;
                return (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div>
                      <p className="font-medium">{d.name}</p>
                      <p className="text-sm tabular-nums text-[var(--foreground-muted)]">{formatTry(d.price)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`${d.name} azalt`}
                        disabled={q === 0}
                        onClick={() => setDrinkQty(d.id, q - 1)}
                        className="h-10 w-10 rounded-full border border-white/15 text-xl disabled:opacity-30"
                      >
                        −
                      </button>
                      <span className="w-6 text-center tabular-nums" aria-live="polite">
                        {q}
                      </span>
                      <button
                        type="button"
                        aria-label={`${d.name} ekle`}
                        disabled={q >= 10}
                        onClick={() => setDrinkQty(d.id, q + 1)}
                        className="h-10 w-10 rounded-full border border-[#d4af37]/50 text-xl text-[#fde68a] disabled:opacity-30"
                      >
                        +
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <label className="mt-8 block">
          <span className="text-sm font-medium">Adın</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 30))}
            autoComplete="given-name"
            placeholder="Siparişini adınla çağıracağız"
            className="mt-2 min-h-12 w-full rounded-xl border border-white/12 bg-[var(--surface)] px-3 text-base outline-none focus:border-[#d4af37]"
          />
          <span className="mt-1 block text-xs text-[var(--foreground-muted)]">
            Adın yalnızca siparişini teslim etmek için kullanılır.
          </span>
        </label>

        {error ? (
          <p className="mt-4 rounded-xl border border-red-400/40 bg-red-950/40 px-4 py-3 text-sm text-[#fecaca]" role="alert">
            {error}
          </p>
        ) : null}

        <BottomBar>
          <div className="mb-2 flex justify-between text-sm">
            <span className="text-[var(--foreground-muted)]">Toplam · ödeme kasada</span>
            <span className="font-semibold tabular-nums text-[#e8c76a]">{formatTry(total)}</span>
          </div>
          <button
            type="button"
            disabled={submitting || cart.length === 0 || !storeOpen}
            onClick={() => void submit()}
            className="min-h-14 w-full rounded-full bg-[var(--accent)] text-lg font-semibold text-[var(--accent-foreground)] disabled:opacity-40"
          >
            {submitting ? "Gönderiliyor…" : "Siparişi gönder"}
          </button>
        </BottomBar>
      </Shell>
    );
  }

  /* ----- Menü seçimi (ana ekran) ----- */
  return (
    <Shell>
      <header className="pt-6 text-center">
        <p className="font-[family-name:var(--font-display)] text-3xl font-semibold text-[#e8c76a]">Beyrancı Amca</p>
        <p className="mt-2 text-lg">Sandviçini kendin yap</p>
        <p className="mt-1 text-sm text-[var(--foreground-muted)]">Seç, gönder, numaranla tezgâhtan al.</p>
      </header>

      {!storeOpen ? <ClosedNote message={storeMessage} /> : null}

      <div className="mt-8 grid gap-4">
        {menu.menus.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => openBuilder(m)}
            className="group rounded-3xl border border-[#d4af37]/30 bg-gradient-to-br from-[var(--surface-elevated)] to-[var(--surface)] p-6 text-left transition-colors active:border-[#d4af37]"
          >
            <div className="flex items-start justify-between gap-3">
              <p className="font-[family-name:var(--font-display)] text-2xl font-semibold">{m.title}</p>
              <p className="rounded-full bg-[#d4af37]/15 px-3 py-1 text-lg font-semibold tabular-nums text-[#fde68a]">
                {formatTry(m.price)}
              </p>
            </div>
            <p className="mt-2 text-[var(--foreground-muted)]">
              {m.ingredients.length} malzeme arasından seç · {m.includedTea} çay dahil
            </p>
            <p className="mt-3 line-clamp-2 text-sm text-[var(--foreground-muted)]">
              {m.ingredients.slice(0, 8).map((i) => i.name).join(", ")}
              {m.ingredients.length > 8 ? "…" : ""}
            </p>
            <p className="mt-4 font-semibold text-[var(--accent-soft)]">Malzemeleri seç →</p>
          </button>
        ))}
      </div>

      {itemCount > 0 ? (
        <BottomBar>
          <button
            type="button"
            onClick={() => setScreen("cart")}
            className="flex min-h-14 w-full items-center justify-between rounded-full bg-[var(--accent)] px-6 text-lg font-semibold text-[var(--accent-foreground)]"
          >
            <span>Sepet ({itemCount})</span>
            <span className="tabular-nums">{formatTry(total)} →</span>
          </button>
        </BottomBar>
      ) : null}
    </Shell>
  );
}

/* ---------- Yardımcı bileşenler ---------- */
function Shell({ children, onBack, title }: { children: React.ReactNode; onBack?: () => void; title?: string }) {
  return (
    <main className="mx-auto min-h-dvh max-w-lg px-4 pb-40 pt-[max(env(safe-area-inset-top),0.75rem)] text-[var(--foreground)]">
      {onBack ? (
        <div className="sticky top-0 z-10 -mx-4 flex items-center gap-3 border-b border-white/[0.06] bg-[var(--background)]/95 px-4 py-3 backdrop-blur">
          <button
            type="button"
            onClick={onBack}
            aria-label="Geri"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 text-xl"
          >
            ←
          </button>
          <h1 className="text-lg font-semibold">{title}</h1>
        </div>
      ) : null}
      {children}
    </main>
  );
}

function BottomBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.08] bg-[var(--background)]/95 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 backdrop-blur">
      <div className="mx-auto max-w-lg">{children}</div>
    </div>
  );
}

function ClosedNote({ message }: { message: string }) {
  return (
    <p className="mt-6 rounded-2xl border border-amber-400/40 bg-amber-950/40 px-4 py-3 text-center text-amber-100" role="status">
      {message || "Şu an sipariş alınmıyor."}
    </p>
  );
}
