-- =====================================================================
-- Beyrancı Amca — Restoran içi QR sipariş (sandviç menüsü)
-- Sipariş kanalı (ileride kiosk/kasa da aynı altyapıyı kullanır),
-- günlük kısa sipariş numarası (#001…), sandviç malzemeleri.
--
-- ÖNCE TEST veritabanında çalıştırın. Tekrar çalıştırmak güvenlidir.
-- Paket servis siparişlerinin davranışı DEĞİŞMEZ.
-- =====================================================================

-- ---------- 1. Sipariş kanalı ----------
DO $$ BEGIN
  CREATE TYPE public.order_channel AS ENUM ('delivery', 'qr', 'kiosk', 'pos');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS channel public.order_channel NOT NULL DEFAULT 'delivery',
  ADD COLUMN IF NOT EXISTS daily_date date,
  ADD COLUMN IF NOT EXISTS daily_number integer CHECK (daily_number IS NULL OR daily_number > 0),
  -- Müşterinin telefonundaki anonim cihaz kimliği (aynı anda tek açık sipariş kuralı için)
  ADD COLUMN IF NOT EXISTS client_device_id text
    CHECK (client_device_id IS NULL OR char_length(client_device_id) BETWEEN 8 AND 100);

-- Restoran içi siparişte telefon, adres ve ödeme yöntemi yok
ALTER TABLE public.orders ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE public.orders ALTER COLUMN address DROP NOT NULL;
ALTER TABLE public.orders ALTER COLUMN payment_method DROP NOT NULL;

-- 1.250 TL alt sınırı ve zorunlu alanlar yalnızca paket servis için
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_min_total;
ALTER TABLE public.orders ADD CONSTRAINT orders_min_total
  CHECK (channel <> 'delivery' OR total >= 1250) NOT VALID;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_delivery_fields;
ALTER TABLE public.orders ADD CONSTRAINT orders_delivery_fields
  CHECK (channel <> 'delivery' OR (phone IS NOT NULL AND address IS NOT NULL AND payment_method IS NOT NULL)) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS orders_daily_number_key
  ON public.orders (daily_date, daily_number) WHERE daily_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_client_device_idx
  ON public.orders (client_device_id, created_at DESC) WHERE client_device_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_channel_idx ON public.orders (channel, created_at DESC);

-- ---------- 2. Günlük sipariş numarası (#001, #002 … her gün sıfırlanır) ----------
CREATE TABLE IF NOT EXISTS public.order_daily_counters (
  day date PRIMARY KEY,
  last_value integer NOT NULL DEFAULT 0
);
ALTER TABLE public.order_daily_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_daily_counters FROM anon, authenticated;
GRANT ALL ON public.order_daily_counters TO service_role;

CREATE OR REPLACE FUNCTION public.assign_daily_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d date := (now() AT TIME ZONE 'Europe/Istanbul')::date;
  n integer;
BEGIN
  IF NEW.channel = 'delivery' THEN
    RETURN NEW;
  END IF;
  -- Satır kilidiyle atomik artış: aynı anda gelen iki sipariş aynı numarayı alamaz
  INSERT INTO public.order_daily_counters AS c (day, last_value)
  VALUES (d, 1)
  ON CONFLICT (day) DO UPDATE SET last_value = c.last_value + 1
  RETURNING c.last_value INTO n;
  NEW.daily_date := d;
  NEW.daily_number := n;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_daily_number() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS orders_assign_daily_number ON public.orders;
CREATE TRIGGER orders_assign_daily_number BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE PROCEDURE public.assign_daily_number();

-- ---------- 3. Sandviç menüleri (Tuzlu / Şekerli) ----------
CREATE TABLE IF NOT EXISTS public.sandwich_menus (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  description text CHECK (description IS NULL OR char_length(description) <= 300),
  price numeric(12, 2) NOT NULL CHECK (price >= 0),
  -- Fiyata dahil çay sayısı
  included_tea integer NOT NULL DEFAULT 1 CHECK (included_tea BETWEEN 0 AND 5),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sandwich_ingredients (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
  menu_id text NOT NULL REFERENCES public.sandwich_menus (id) ON UPDATE CASCADE,
  group_name text CHECK (group_name IS NULL OR char_length(group_name) <= 60),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  sort_order integer NOT NULL DEFAULT 0,
  -- "Bugün yok" için kapatılabilir
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sandwich_ingredients_menu_idx
  ON public.sandwich_ingredients (menu_id, sort_order);

DROP TRIGGER IF EXISTS sandwich_menus_set_updated_at ON public.sandwich_menus;
CREATE TRIGGER sandwich_menus_set_updated_at BEFORE UPDATE ON public.sandwich_menus
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();
DROP TRIGGER IF EXISTS sandwich_ingredients_set_updated_at ON public.sandwich_ingredients;
CREATE TRIGGER sandwich_ingredients_set_updated_at BEFORE UPDATE ON public.sandwich_ingredients
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

ALTER TABLE public.sandwich_menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sandwich_ingredients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sandwich_menus_read ON public.sandwich_menus;
CREATE POLICY sandwich_menus_read ON public.sandwich_menus FOR SELECT TO anon, authenticated
  USING (is_active OR public.is_staff());
DROP POLICY IF EXISTS sandwich_menus_admin_write ON public.sandwich_menus;
CREATE POLICY sandwich_menus_admin_write ON public.sandwich_menus FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS sandwich_ingredients_read ON public.sandwich_ingredients;
CREATE POLICY sandwich_ingredients_read ON public.sandwich_ingredients FOR SELECT TO anon, authenticated
  USING (is_active OR public.is_staff());
DROP POLICY IF EXISTS sandwich_ingredients_admin_write ON public.sandwich_ingredients;
CREATE POLICY sandwich_ingredients_admin_write ON public.sandwich_ingredients FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE ALL ON public.sandwich_menus, public.sandwich_ingredients FROM anon, authenticated;
GRANT SELECT ON public.sandwich_menus, public.sandwich_ingredients TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.sandwich_menus, public.sandwich_ingredients TO authenticated;
GRANT ALL ON public.sandwich_menus, public.sandwich_ingredients TO service_role;

-- ---------- 4. Menü verisi (Aralık 2026, el yazısı menüden) ----------
INSERT INTO public.sandwich_menus (id, title, description, price, included_tea, sort_order) VALUES
  ('tuzlu', 'Tuzlu Sandviç', 'Malzemelerini sen seç. 1 çay dahil.', 200, 1, 0),
  ('sekerli', 'Şekerli Sandviç', 'Malzemelerini sen seç. 1 çay dahil.', 200, 1, 10)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sandwich_ingredients (id, menu_id, group_name, name, sort_order) VALUES
  ('tuzlu-avokado',              'tuzlu', 'Peynir ve ezmeler',   'Avokado',              10),
  ('tuzlu-labne',                'tuzlu', 'Peynir ve ezmeler',   'Labne',                20),
  ('tuzlu-taze-peynir',          'tuzlu', 'Peynir ve ezmeler',   'Taze peynir',          30),
  ('tuzlu-krem-peynir',          'tuzlu', 'Peynir ve ezmeler',   'Krem peynir',          40),
  ('tuzlu-cecil-peyniri',        'tuzlu', 'Peynir ve ezmeler',   'Çeçil peyniri',        50),
  ('tuzlu-kasar-peyniri',        'tuzlu', 'Peynir ve ezmeler',   'Kaşar peyniri',        60),
  ('tuzlu-ezine-peyniri',        'tuzlu', 'Peynir ve ezmeler',   'Ezine peyniri',        70),
  ('tuzlu-tulum-peyniri',        'tuzlu', 'Peynir ve ezmeler',   'Tulum peyniri',        80),
  ('tuzlu-zeytin-ezmesi',        'tuzlu', 'Zeytin',              'Zeytin ezmesi',        110),
  ('tuzlu-zeytin-dilim',         'tuzlu', 'Zeytin',              'Zeytin (dilim)',       120),
  ('tuzlu-yesil-zeytin-izgara',  'tuzlu', 'Zeytin',              'Yeşil zeytin ızgara',  130),
  ('tuzlu-salam',                'tuzlu', 'Şarküteri ve yumurta','Salam',                210),
  ('tuzlu-sosis',                'tuzlu', 'Şarküteri ve yumurta','Sosis',                220),
  ('tuzlu-sucuk',                'tuzlu', 'Şarküteri ve yumurta','Sucuk',                230),
  ('tuzlu-haslanmis-yumurta',    'tuzlu', 'Şarküteri ve yumurta','Haşlanmış yumurta',    240),
  ('tuzlu-rus-salatasi',         'tuzlu', 'Mezeler',             'Rus salatası',         310),
  ('tuzlu-acuka',                'tuzlu', 'Mezeler',             'Acuka',                320),
  ('tuzlu-patates-kizartmasi',   'tuzlu', 'Kızartmalar',         'Patates kızartması',   410),
  ('tuzlu-patlican-kizartmasi',  'tuzlu', 'Kızartmalar',         'Patlıcan kızartması',  420),
  ('tuzlu-biber-kizartmasi',     'tuzlu', 'Kızartmalar',         'Biber kızartması',     430),
  ('tuzlu-domates',              'tuzlu', 'Söğüş ve yeşillik',   'Domates',              510),
  ('tuzlu-salatalik',            'tuzlu', 'Söğüş ve yeşillik',   'Salatalık',            520),
  ('tuzlu-maydanoz',             'tuzlu', 'Söğüş ve yeşillik',   'Maydanoz',             530),
  ('tuzlu-roka',                 'tuzlu', 'Söğüş ve yeşillik',   'Roka',                 540),
  ('tuzlu-biber',                'tuzlu', 'Söğüş ve yeşillik',   'Biber',                550),
  ('tuzlu-karamelize-sogan',     'tuzlu', 'Diğer',               'Karamelize soğan',     610),
  ('sekerli-nutella',            'sekerli', NULL,                'Nutella',              10),
  ('sekerli-bal',                'sekerli', NULL,                'Bal',                  20),
  ('sekerli-tereyagi',           'sekerli', NULL,                'Tereyağı',             30),
  ('sekerli-kaymak',             'sekerli', NULL,                'Kaymak',               40),
  ('sekerli-tahin',              'sekerli', NULL,                'Tahin',                50),
  ('sekerli-helva',              'sekerli', NULL,                'Helva',                60),
  ('sekerli-muz',                'sekerli', NULL,                'Muz',                  70),
  ('sekerli-kavrulmus-findik',   'sekerli', NULL,                'Kavrulmuş fındık',     80),
  ('sekerli-fistik',             'sekerli', NULL,                'Fıstık',               90)
ON CONFLICT (id) DO NOTHING;

-- Çay ve Türk kahvesi paket serviste satılmıyordu (is_orderable=false); restoran içi QR siparişte
-- içecekler doğrudan "icecekler" kategorisinden okunur, bu yüzden burada değişiklik gerekmez.
