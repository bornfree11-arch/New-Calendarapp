/*
# Booking Services, Weekly Availability Hours & Appointment Meeting Tracking

## Overview
Additive-only migration introducing configurable per-company booking services,
weekly availability hours, and In-Person vs. Phone + booking metadata on
`public.appointments`.

Does NOT modify or drop any shared tables (`public.companies`, `public.app_users`,
`public.customers`, `public.sent_emails`, `public.payroll_runs`).

## 1. New Table: `public.booking_services`
- `id` (uuid PK)
- `company_id` (uuid FK to `calendar_companies` if present, else `companies`)
- `name` (text)
- `duration_minutes` (int, default 30)
- `allowed_format` (text: 'in_person' | 'phone' | 'both', default 'both')
- `is_active` (boolean, default true)
- `sort_order` (int, default 0)
- `created_at` (timestamptz)

## 2. New Table: `public.booking_availability`
- `id` (uuid PK)
- `company_id` (uuid FK to `calendar_companies` if present, else `companies`)
- `day_of_week` (int 0-6, 0=Sunday)
- `is_open` (boolean, default true)
- `start_time` (time, default '09:00')
- `end_time` (time, default '17:00')
- `buffer_minutes` (int, default 0)
- `min_notice_hours` (int, default 2)
- `max_advance_days` (int, default 60)
- `updated_at` (timestamptz)

## 3. Additive Columns on `public.appointments`
- `service_id` (uuid nullable FK to `public.booking_services(id)`)
- `title` (text nullable)
- `meeting_type` (text, default 'in_person', values 'in_person' | 'phone')
- `booking_source` (text, default 'internal', values 'internal' | 'public_web')
- `manage_token` (uuid default gen_random_uuid(), unique index)
- Relaxes `duration_minutes` check on `public.appointments` so 15-min and custom service durations work.

## 4. Security & RLS
- Ensures `public.is_approved_user()` exists if not already defined.
- Authenticated approved users (`public.is_approved_user()`) have full access to
  `booking_services` and `booking_availability`.
- Public `anon` role has read-only access to active `booking_services` (`is_active = true`)
  and open `booking_availability` (`is_open = true`) only.
*/

-- ============================================================================
-- 0. Ensure public.is_approved_user() exists without overwriting shared def
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'is_approved_user'
  ) THEN
    CREATE FUNCTION public.is_approved_user()
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
      SELECT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid() AND status = 'active'
      );
    $fn$;
  END IF;
END $$;

-- ============================================================================
-- 1. public.booking_services
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.booking_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  name text NOT NULL,
  duration_minutes int NOT NULL DEFAULT 30 CHECK (duration_minutes > 0 AND duration_minutes <= 480),
  allowed_format text NOT NULL DEFAULT 'both' CHECK (allowed_format IN ('in_person', 'phone', 'both')),
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'booking_services'
      AND constraint_name = 'booking_services_company_id_fkey'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'calendar_companies' AND table_type = 'BASE TABLE'
    ) THEN
      ALTER TABLE public.booking_services
        ADD CONSTRAINT booking_services_company_id_fkey
        FOREIGN KEY (company_id) REFERENCES public.calendar_companies(id) ON DELETE CASCADE;
    ELSIF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'companies' AND table_type = 'BASE TABLE'
    ) THEN
      ALTER TABLE public.booking_services
        ADD CONSTRAINT booking_services_company_id_fkey
        FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_booking_services_company_sort
  ON public.booking_services (company_id, sort_order, created_at);

-- ============================================================================
-- 2. public.booking_availability
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.booking_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  day_of_week int NOT NULL CHECK (day_of_week >= 0 AND day_of_week <= 6),
  is_open boolean NOT NULL DEFAULT true,
  start_time time NOT NULL DEFAULT '09:00:00',
  end_time time NOT NULL DEFAULT '17:00:00',
  buffer_minutes int NOT NULL DEFAULT 0 CHECK (buffer_minutes >= 0 AND buffer_minutes <= 240),
  min_notice_hours int NOT NULL DEFAULT 2 CHECK (min_notice_hours >= 0 AND min_notice_hours <= 720),
  max_advance_days int NOT NULL DEFAULT 60 CHECK (max_advance_days >= 1 AND max_advance_days <= 730),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_availability_company_day_unique UNIQUE (company_id, day_of_week)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'booking_availability'
      AND constraint_name = 'booking_availability_company_id_fkey'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'calendar_companies' AND table_type = 'BASE TABLE'
    ) THEN
      ALTER TABLE public.booking_availability
        ADD CONSTRAINT booking_availability_company_id_fkey
        FOREIGN KEY (company_id) REFERENCES public.calendar_companies(id) ON DELETE CASCADE;
    ELSIF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'companies' AND table_type = 'BASE TABLE'
    ) THEN
      ALTER TABLE public.booking_availability
        ADD CONSTRAINT booking_availability_company_id_fkey
        FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_booking_availability_company_day
  ON public.booking_availability (company_id, day_of_week);

DROP TRIGGER IF EXISTS booking_availability_updated_at ON public.booking_availability;
CREATE TRIGGER booking_availability_updated_at
  BEFORE UPDATE ON public.booking_availability
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ============================================================================
-- 3. RLS & Grants for booking_services and booking_availability
-- ============================================================================
ALTER TABLE public.booking_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_availability ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.booking_services TO anon;
GRANT SELECT ON public.booking_availability TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.booking_services TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.booking_availability TO authenticated;
GRANT ALL ON public.booking_services TO service_role;
GRANT ALL ON public.booking_availability TO service_role;

DROP POLICY IF EXISTS "booking_services_authenticated_all" ON public.booking_services;
CREATE POLICY "booking_services_authenticated_all"
  ON public.booking_services
  FOR ALL
  TO authenticated
  USING (public.is_approved_user())
  WITH CHECK (public.is_approved_user());

DROP POLICY IF EXISTS "booking_services_anon_select_active" ON public.booking_services;
CREATE POLICY "booking_services_anon_select_active"
  ON public.booking_services
  FOR SELECT
  TO anon
  USING (is_active = true);

DROP POLICY IF EXISTS "booking_availability_authenticated_all" ON public.booking_availability;
CREATE POLICY "booking_availability_authenticated_all"
  ON public.booking_availability
  FOR ALL
  TO authenticated
  USING (public.is_approved_user())
  WITH CHECK (public.is_approved_user());

DROP POLICY IF EXISTS "booking_availability_anon_select_active" ON public.booking_availability;
CREATE POLICY "booking_availability_anon_select_active"
  ON public.booking_availability
  FOR SELECT
  TO anon
  USING (is_open = true);

-- ============================================================================
-- 4. Additive columns on public.appointments
-- ============================================================================
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS service_id uuid REFERENCES public.booking_services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS meeting_type text NOT NULL DEFAULT 'in_person',
  ADD COLUMN IF NOT EXISTS booking_source text NOT NULL DEFAULT 'internal',
  ADD COLUMN IF NOT EXISTS manage_token uuid NOT NULL DEFAULT gen_random_uuid();

DO $$
DECLARE
  c_name text;
BEGIN
  -- Relax legacy duration_minutes check so 15-min & custom durations are allowed
  FOR c_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'appointments'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%duration_minutes%'
  LOOP
    EXECUTE format('ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.appointments
    ADD CONSTRAINT appointments_duration_minutes_check
    CHECK (duration_minutes > 0 AND duration_minutes <= 480);

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.appointments'::regclass
      AND conname = 'appointments_meeting_type_check'
  ) THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_meeting_type_check
      CHECK (meeting_type IN ('in_person', 'phone'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.appointments'::regclass
      AND conname = 'appointments_booking_source_check'
  ) THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_booking_source_check
      CHECK (booking_source IN ('internal', 'public_web'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_manage_token
  ON public.appointments (manage_token);

CREATE INDEX IF NOT EXISTS idx_appointments_service_id
  ON public.appointments (service_id);
