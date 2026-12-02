-- SHUK V2 synthetic test fixtures. Run ONLY in a new, empty dedicated PostgreSQL database.
-- Never run in the operating Supabase database. No real customers or payments.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')) THEN
    RAISE EXCEPTION 'Refusing to initialize a non-empty public schema';
  END IF;
END $$;
CREATE TABLE public.shuk_test_environment (purpose text PRIMARY KEY CHECK(purpose='shuk-v2-synthetic-only'));
INSERT INTO public.shuk_test_environment VALUES ('shuk-v2-synthetic-only');
CREATE TABLE public.stores (id uuid PRIMARY KEY, slug text NOT NULL UNIQUE);
CREATE TABLE public.orders (
 id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES public.stores(id),
 order_number text NOT NULL, type text NOT NULL CHECK(type IN ('takeout','dine_in')),
 status text NOT NULL CHECK(status IN ('pending','accepted','cooking','ready','completed','cancelled')),
 payment_status text NOT NULL CHECK(payment_status IN ('paid','unpaid','failed','cancelled')),
 total_price integer NOT NULL CHECK(total_price>=0), created_at timestamptz NOT NULL DEFAULT now(),
 request_note text
);
CREATE TABLE public.order_items (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES public.orders(id),
 menu_name text NOT NULL, quantity integer NOT NULL CHECK(quantity>0), selected_options jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE public.payment_logs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES public.orders(id),
 action text NOT NULL, is_success boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.shuk_admin_v2_workflow (
 order_id uuid PRIMARY KEY REFERENCES public.orders(id),stage text NOT NULL CHECK(stage IN ('cooking','ready','completed')),
 accepted_at timestamptz NOT NULL,due_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),updated_by text NOT NULL
);
CREATE TABLE public.shuk_admin_v2_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,order_id uuid NOT NULL REFERENCES public.orders(id),
 action text NOT NULL,actor_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.shuk_admin_v2_notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,order_id uuid NOT NULL REFERENCES public.orders(id),
 event text NOT NULL,state text NOT NULL CHECK(state IN ('simulated','no_recipient')),
 message text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(order_id,event)
);
CREATE TABLE public.shuk_admin_v2_customer (
 order_id uuid PRIMARY KEY REFERENCES public.orders(id), token_hash text NOT NULL UNIQUE,
 phone_registered boolean NOT NULL DEFAULT false
);
CREATE INDEX shuk_fixture_orders_store_idx ON public.orders(store_id,created_at);
CREATE INDEX shuk_fixture_payments_order_idx ON public.payment_logs(order_id);
-- Disable any direct REST exposure on Supabase. The application uses a server-only PG connection.
ALTER TABLE public.shuk_test_environment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shuk_admin_v2_workflow ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shuk_admin_v2_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shuk_admin_v2_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shuk_admin_v2_customer ENABLE ROW LEVEL SECURITY;
INSERT INTO public.stores(id,slug) VALUES ('a0000000-0000-4000-8000-000000000001','supercrispy-jc');
INSERT INTO public.orders(id,store_id,order_number,type,status,payment_status,total_price,request_note) VALUES
 ('b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','#9001','takeout','accepted','paid',9900,'가상 승인 주문'),
 ('b0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','#9002','takeout','pending','unpaid',9900,'미결제 제외 확인'),
 ('b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','#9003','takeout','accepted','paid',9900,'승인 기록 없음: 검토 대상');
INSERT INTO public.order_items(order_id,menu_name,quantity) SELECT id,'테스트 치킨',1 FROM public.orders;
INSERT INTO public.payment_logs(order_id,action,is_success) VALUES ('b0000000-0000-4000-8000-000000000001','approve',true);
COMMIT;
