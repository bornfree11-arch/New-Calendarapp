/*
# Strict Single-Staff Public Booking Assignment (Jeanne Only)

## Overview
Updates the public self-service booking & reschedule RPCs so ALL public web
bookings are strictly assigned to Jeanne (`jeanne@stressfreetaxes.com`) and
NEVER roll over to other staff members (`Luz Mejia`, `Maria Balladares`,
`Mayerline Arias`).

## Changes
1. `public._resolve_public_booking_assignee()`
   - Resolves strictly to the active profile with `lower(trim(email)) = 'jeanne@stressfreetaxes.com'`.
   - Raises an exception if not found or inactive.
2. `public.get_public_booking_context(p_company_slug)`
   - Verifies the active assignee (`jeanne@stressfreetaxes.com`) exists before
     returning `found = true`.
3. `public.get_public_busy_slots(p_company_id, p_date, p_exclude_appointment_id)`
   - Resolves `v_assigned_to` strictly to Jeanne (`jeanne@stressfreetaxes.com`).
   - Returns ONLY `(start_time, end_time)` for Jeanne's non-cancelled appointments
     (`lower(trim(COALESCE(status, ''))) NOT IN ('cancelled', 'canceled')`)
     on `p_date` across all companies/blocks so her real-time availability is
     always accurate.
4. `public.public_book_appointment(...)`
   - Resolves `v_assigned_to` strictly to Jeanne (`jeanne@stressfreetaxes.com`)
     with zero multi-staff rollover.
   - Locks on `(v_assigned_to, p_appointment_date)` via `pg_advisory_xact_lock`.
   - Re-verifies no overlapping non-cancelled appointment exists for
     `v_assigned_to` (including `buffer_minutes`).
   - Catches `exclusion_violation` from `no_same_coworker_overlap` and raises:
     `SLOT_UNAVAILABLE: That time slot was just booked. Please select another time.`
5. `public.public_manage_appointment(...)`
   - On `'reschedule'`, enforces the same strict Jeanne-only assignment,
     `(v_assigned_to, p_new_date)` advisory lock, non-cancelled overlap check
     with buffer minutes, and `exclusion_violation` handling.
*/

-- ============================================================================
-- 1. Internal helper: strictly resolve Jeanne's active profile ID
-- ============================================================================
CREATE OR REPLACE FUNCTION public._resolve_public_booking_assignee()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignee_id uuid;
BEGIN
  SELECT p.id
  INTO v_assignee_id
  FROM public.profiles p
  WHERE lower(trim(COALESCE(p.email, ''))) = 'jeanne@stressfreetaxes.com'
    AND p.status = 'active'
  LIMIT 1;

  IF v_assignee_id IS NULL THEN
    RAISE EXCEPTION 'Online booking is temporarily unavailable because the assigned specialist (jeanne@stressfreetaxes.com) is unavailable.';
  END IF;

  RETURN v_assignee_id;
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_public_booking_assignee() FROM PUBLIC;

-- ============================================================================
-- 2. Public RPC: get_public_booking_context
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_public_booking_context(
  p_company_slug text DEFAULT 'stress-free-taxes'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company jsonb;
  v_company_id uuid;
  v_assigned_to uuid;
  v_tz text := 'America/New_York';
  v_services jsonb;
  v_availability jsonb;
BEGIN
  v_company := public._resolve_bookable_company(NULL, p_company_slug);
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('found', false, 'error', 'Booking page is not configured for this company.');
  END IF;

  SELECT p.id
  INTO v_assigned_to
  FROM public.profiles p
  WHERE lower(trim(COALESCE(p.email, ''))) = 'jeanne@stressfreetaxes.com'
    AND p.status = 'active'
  LIMIT 1;

  IF v_assigned_to IS NULL THEN
    RETURN jsonb_build_object(
      'found', false,
      'error', 'Online booking is temporarily unavailable. Please call our office at 786-486-1750.'
    );
  END IF;

  v_company_id := (v_company->>'id')::uuid;

  SELECT COALESCE(business_timezone, 'America/New_York')
  INTO v_tz
  FROM public.app_settings
  WHERE id = 1;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'company_id', s.company_id,
        'name', s.name,
        'duration_minutes', s.duration_minutes,
        'allowed_format', s.allowed_format,
        'is_active', s.is_active,
        'sort_order', s.sort_order
      )
      ORDER BY s.sort_order ASC, s.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_services
  FROM public.booking_services s
  WHERE s.company_id = v_company_id
    AND s.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'day_of_week', a.day_of_week,
        'is_open', a.is_open,
        'start_time', to_char(a.start_time, 'HH24:MI'),
        'end_time', to_char(a.end_time, 'HH24:MI'),
        'buffer_minutes', a.buffer_minutes,
        'min_notice_hours', a.min_notice_hours,
        'max_advance_days', a.max_advance_days
      )
      ORDER BY a.day_of_week ASC
    ),
    '[]'::jsonb
  )
  INTO v_availability
  FROM public.booking_availability a
  WHERE a.company_id = v_company_id;

  RETURN jsonb_build_object(
    'found', true,
    'company', v_company,
    'services', v_services,
    'availability', v_availability,
    'business_timezone', COALESCE(v_tz, 'America/New_York')
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_booking_context(text) TO anon, authenticated;

-- ============================================================================
-- 3. Public RPC: get_public_busy_slots (strictly Jeanne's calendar)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_public_busy_slots(
  p_company_id uuid,
  p_date date,
  p_exclude_appointment_id uuid DEFAULT NULL
)
RETURNS TABLE(start_time text, end_time text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assigned_to uuid;
BEGIN
  IF p_company_id IS NULL OR p_date IS NULL THEN
    RETURN;
  END IF;

  IF public._resolve_bookable_company(p_company_id, NULL) IS NULL THEN
    RAISE EXCEPTION 'Invalid or inactive company selected for online booking.';
  END IF;

  v_assigned_to := public._resolve_public_booking_assignee();

  RETURN QUERY
  SELECT
    to_char(a.start_time, 'HH24:MI:SS') AS start_time,
    to_char(a.end_time, 'HH24:MI:SS') AS end_time
  FROM public.appointments a
  WHERE a.assigned_to = v_assigned_to
    AND a.appointment_date = p_date
    AND lower(trim(COALESCE(a.status, ''))) NOT IN ('cancelled', 'canceled')
    AND (p_exclude_appointment_id IS NULL OR a.id <> p_exclude_appointment_id)
  ORDER BY a.start_time ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_busy_slots(uuid, date, uuid) TO anon, authenticated;

-- ============================================================================
-- 4. Public RPC: public_book_appointment (strictly Jeanne only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.public_book_appointment(
  p_company_id uuid,
  p_service_id uuid,
  p_meeting_type text,
  p_appointment_date date,
  p_start_time time,
  p_client_name text,
  p_client_phone text,
  p_client_email text,
  p_notes text DEFAULT '',
  p_website_url text DEFAULT '',
  p_elapsed_seconds numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company jsonb;
  v_service public.booking_services%ROWTYPE;
  v_avail public.booking_availability%ROWTYPE;
  v_has_avail_config boolean := false;
  v_is_open boolean;
  v_open_start time;
  v_open_end time;
  v_buffer_minutes int;
  v_min_notice_hours int;
  v_max_advance_days int;
  v_tz text := 'America/New_York';
  v_now_local timestamp;
  v_slot_ts timestamp;
  v_dow int;
  v_duration int;
  v_end_time time;
  v_client_name text := trim(regexp_replace(COALESCE(p_client_name, ''), '\s+', ' ', 'g'));
  v_phone_digits text;
  v_phone_formatted text;
  v_phone_valid boolean;
  v_email text := lower(trim(COALESCE(p_client_email, '')));
  v_meeting_type text := lower(trim(COALESCE(p_meeting_type, 'in_person')));
  v_notes text := left(trim(COALESCE(p_notes, '')), 2000);
  v_future_count int := 0;
  v_conflict_exists boolean := false;
  v_assigned_to uuid;
  v_customer_id uuid;
  v_existing_cust public.customers%ROWTYPE;
  v_appt_type text;
  v_company_snapshot jsonb;
  v_inserted public.appointments%ROWTYPE;
BEGIN
  -- 1. Bot & Honeypot checks
  IF COALESCE(trim(p_website_url), '') <> '' THEN
    RAISE EXCEPTION 'Unable to process booking request.';
  END IF;

  IF COALESCE(p_elapsed_seconds, 0) < 3 THEN
    RAISE EXCEPTION 'Please take a moment to review your appointment details before submitting.';
  END IF;

  -- 2. Validate company is bookable (Stress Free Taxes or Smarter Future, LLC)
  v_company := public._resolve_bookable_company(p_company_id, NULL);
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Invalid or inactive company selected for online booking.';
  END IF;

  -- 3. Strictly resolve single assigned staff profile (Jeanne only)
  v_assigned_to := public._resolve_public_booking_assignee();

  -- 4. Validate service & meeting format
  SELECT * INTO v_service
  FROM public.booking_services
  WHERE id = p_service_id
    AND company_id = p_company_id
    AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected service is unavailable. Please refresh and choose another service.';
  END IF;

  IF v_meeting_type NOT IN ('in_person', 'phone') THEN
    RAISE EXCEPTION 'Please choose In-Person or Phone Call as your meeting format.';
  END IF;

  IF v_service.allowed_format <> 'both' AND v_service.allowed_format <> v_meeting_type THEN
    RAISE EXCEPTION 'The selected service only supports % appointments.',
      CASE WHEN v_service.allowed_format = 'in_person' THEN 'In-Person' ELSE 'Phone Call' END;
  END IF;

  v_duration := v_service.duration_minutes;
  v_end_time := (p_start_time + (v_duration || ' minutes')::interval)::time;

  IF p_start_time < '06:00:00'::time OR p_start_time > '21:00:00'::time OR v_end_time > '22:00:00'::time OR v_end_time <= p_start_time THEN
    RAISE EXCEPTION 'Selected appointment time is outside schedulable hours.';
  END IF;

  -- 5. Validate client info
  IF length(v_client_name) < 2 OR length(v_client_name) > 120 THEN
    RAISE EXCEPTION 'Please enter your full name.';
  END IF;

  SELECT d.digits, d.formatted, d.is_valid
  INTO v_phone_digits, v_phone_formatted, v_phone_valid
  FROM public._normalize_us_phone(p_client_phone) d;

  IF NOT COALESCE(v_phone_valid, false) THEN
    RAISE EXCEPTION 'Please enter a valid 10-digit US phone number.';
  END IF;

  IF v_email = '' OR v_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' THEN
    RAISE EXCEPTION 'Please enter a valid email address.';
  END IF;

  -- 6. Validate availability hours, notice window, and max advance days
  SELECT COALESCE(business_timezone, 'America/New_York')
  INTO v_tz
  FROM public.app_settings
  WHERE id = 1;

  v_now_local := now() AT TIME ZONE COALESCE(v_tz, 'America/New_York');
  v_slot_ts := p_appointment_date::timestamp + p_start_time;
  v_dow := EXTRACT(DOW FROM p_appointment_date)::int;

  SELECT EXISTS(SELECT 1 FROM public.booking_availability WHERE company_id = p_company_id)
  INTO v_has_avail_config;

  IF v_has_avail_config THEN
    SELECT * INTO v_avail
    FROM public.booking_availability
    WHERE company_id = p_company_id AND day_of_week = v_dow
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Appointments are not available on this day of the week.';
    END IF;

    v_is_open := v_avail.is_open;
    v_open_start := v_avail.start_time;
    v_open_end := v_avail.end_time;
    v_buffer_minutes := COALESCE(v_avail.buffer_minutes, 0);
    v_min_notice_hours := COALESCE(v_avail.min_notice_hours, 2);
    v_max_advance_days := COALESCE(v_avail.max_advance_days, 60);
  ELSE
    v_is_open := (v_dow BETWEEN 1 AND 5);
    v_open_start := '09:00:00'::time;
    v_open_end := '17:00:00'::time;
    v_buffer_minutes := 0;
    v_min_notice_hours := 2;
    v_max_advance_days := 60;
  END IF;

  IF NOT v_is_open THEN
    RAISE EXCEPTION 'Our office is closed on the selected date. Please choose another day.';
  END IF;

  IF p_start_time < v_open_start OR v_end_time > v_open_end THEN
    RAISE EXCEPTION 'Selected time is outside available booking hours for that day.';
  END IF;

  IF v_slot_ts < (v_now_local + (v_min_notice_hours || ' hours')::interval) THEN
    RAISE EXCEPTION 'Appointments require at least % hour(s) advance notice. Please pick a later slot.', v_min_notice_hours;
  END IF;

  IF p_appointment_date > (v_now_local::date + v_max_advance_days) THEN
    RAISE EXCEPTION 'Appointments can only be booked up to % days in advance.', v_max_advance_days;
  END IF;

  -- 7. Duplicate / spam guard: max 2 active future appointments per phone or email
  SELECT COUNT(*)
  INTO v_future_count
  FROM public.appointments a
  WHERE a.appointment_date >= v_now_local::date
    AND COALESCE(a.is_personal, false) = false
    AND lower(trim(COALESCE(a.status, ''))) NOT IN ('cancelled', 'canceled', 'completed', 'no-show', 'noshow', 'no_show')
    AND (
      (a.appointment_date > v_now_local::date)
      OR (a.appointment_date = v_now_local::date AND a.end_time > v_now_local::time)
    )
    AND (
      right(regexp_replace(COALESCE(a.client_phone, ''), '\D', '', 'g'), 10) = v_phone_digits
      OR (v_email <> '' AND lower(trim(COALESCE(a.client_email, ''))) = v_email)
    );

  IF v_future_count >= 2 THEN
    RAISE EXCEPTION 'You already have 2 upcoming appointments scheduled. Please use your confirmation link to reschedule or call 786-486-1750.';
  END IF;

  -- 8. Transaction-safe double-booking guard locked on (v_assigned_to, p_appointment_date)
  PERFORM pg_advisory_xact_lock(hashtext(v_assigned_to::text || ':' || p_appointment_date::text));

  SELECT EXISTS(
    SELECT 1
    FROM public.appointments a
    WHERE a.assigned_to = v_assigned_to
      AND a.appointment_date = p_appointment_date
      AND lower(trim(COALESCE(a.status, ''))) NOT IN ('cancelled', 'canceled')
      AND (a.start_time - make_interval(mins => v_buffer_minutes)) < v_end_time
      AND (a.end_time + make_interval(mins => v_buffer_minutes)) > p_start_time
  ) INTO v_conflict_exists;

  IF v_conflict_exists THEN
    RAISE EXCEPTION 'SLOT_UNAVAILABLE: That time slot was just booked. Please select another time.';
  END IF;

  -- 9. Deduplicate or create customer in public.customers
  SELECT * INTO v_existing_cust
  FROM public.customers c
  WHERE (c.company_id = p_company_id OR c.is_global = true)
    AND right(regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g'), 10) = v_phone_digits
  ORDER BY (c.company_id = p_company_id) DESC, c.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT * INTO v_existing_cust
    FROM public.customers c
    WHERE (c.company_id = p_company_id OR c.is_global = true)
      AND lower(trim(COALESCE(c.email, ''))) = v_email
    ORDER BY (c.company_id = p_company_id) DESC, c.created_at ASC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    v_customer_id := v_existing_cust.id;
    UPDATE public.customers
    SET
      full_name = CASE WHEN COALESCE(trim(full_name), '') = '' THEN v_client_name ELSE full_name END,
      phone = CASE WHEN COALESCE(trim(phone), '') = '' THEN v_phone_formatted ELSE phone END,
      email = CASE WHEN COALESCE(trim(email), '') = '' THEN v_email ELSE email END,
      updated_at = now()
    WHERE id = v_customer_id
      AND (
        COALESCE(trim(full_name), '') = ''
        OR COALESCE(trim(phone), '') = ''
        OR COALESCE(trim(email), '') = ''
      );
  ELSE
    INSERT INTO public.customers (
      full_name,
      phone,
      email,
      notes,
      tags,
      company_id,
      assigned_user_id,
      is_global,
      send_whatsapp,
      created_by,
      created_at,
      updated_at
    )
    VALUES (
      v_client_name,
      v_phone_formatted,
      v_email,
      '',
      '{}',
      p_company_id,
      v_assigned_to,
      false,
      true,
      v_assigned_to,
      now(),
      now()
    )
    RETURNING id INTO v_customer_id;
  END IF;

  -- 10. Insert appointment (exclusion constraint no_same_coworker_overlap also guards concurrency)
  v_appt_type := public._suggest_appointment_type(v_service.name);
  v_company_snapshot := jsonb_build_object(
    'name', v_company->>'name',
    'address_line1', v_company->>'address_line1',
    'address_line2', v_company->>'address_line2',
    'city', v_company->>'city',
    'state', v_company->>'state',
    'zip_code', v_company->>'zip_code',
    'phone', v_company->>'phone'
  );

  BEGIN
    INSERT INTO public.appointments (
      appointment_date,
      start_time,
      duration_minutes,
      end_time,
      appointment_type,
      service_id,
      title,
      meeting_type,
      booking_source,
      manage_token,
      client_name,
      client_phone,
      client_email,
      notes,
      assigned_to,
      company_id,
      company_snapshot,
      status,
      send_whatsapp,
      customer_id,
      is_personal,
      created_by,
      last_modified_by,
      created_at,
      updated_at
    )
    VALUES (
      p_appointment_date,
      p_start_time,
      v_duration,
      v_end_time,
      v_appt_type,
      v_service.id,
      v_service.name,
      v_meeting_type,
      'public_web',
      gen_random_uuid(),
      v_client_name,
      v_phone_formatted,
      v_email,
      v_notes,
      v_assigned_to,
      p_company_id,
      v_company_snapshot,
      'Scheduled',
      true,
      v_customer_id,
      false,
      v_assigned_to,
      v_assigned_to,
      now(),
      now()
    )
    RETURNING * INTO v_inserted;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'SLOT_UNAVAILABLE: That time slot was just booked. Please select another time.';
  END;

  RETURN jsonb_build_object(
    'id', v_inserted.id,
    'manage_token', v_inserted.manage_token,
    'appointment_date', v_inserted.appointment_date,
    'start_time', to_char(v_inserted.start_time, 'HH24:MI:SS'),
    'end_time', to_char(v_inserted.end_time, 'HH24:MI:SS'),
    'duration_minutes', v_inserted.duration_minutes,
    'title', v_inserted.title,
    'appointment_type', v_inserted.appointment_type,
    'meeting_type', v_inserted.meeting_type,
    'status', v_inserted.status,
    'client_name', v_inserted.client_name,
    'company_id', v_inserted.company_id,
    'company_snapshot', v_company_snapshot
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.public_book_appointment(
  uuid, uuid, text, date, time, text, text, text, text, text, numeric
) TO anon, authenticated;

-- ============================================================================
-- 5. Public RPC: public_manage_appointment (reschedule strictly Jeanne only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.public_manage_appointment(
  p_manage_token uuid,
  p_action text DEFAULT 'get',
  p_new_date date DEFAULT NULL,
  p_new_start_time time DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appt public.appointments%ROWTYPE;
  v_action text := lower(trim(COALESCE(p_action, 'get')));
  v_company jsonb;
  v_service public.booking_services%ROWTYPE;
  v_allowed_format text := 'both';
  v_tz text := 'America/New_York';
  v_now_local timestamp;
  v_curr_slot_ts timestamp;
  v_curr_dow int;
  v_curr_min_notice int := 2;
  v_can_self_manage boolean := true;
  v_cutoff_reason text := NULL;
  v_norm_status text;
  v_availability jsonb;
  v_has_avail_config boolean := false;
  v_new_avail public.booking_availability%ROWTYPE;
  v_new_dow int;
  v_is_open boolean;
  v_open_start time;
  v_open_end time;
  v_buffer_minutes int := 0;
  v_min_notice_hours int := 2;
  v_max_advance_days int := 60;
  v_new_end_time time;
  v_new_slot_ts timestamp;
  v_conflict_exists boolean := false;
  v_new_assigned_to uuid;
  v_send_at timestamptz;
BEGIN
  IF p_manage_token IS NULL THEN
    RAISE EXCEPTION 'Missing appointment management token.';
  END IF;

  IF v_action NOT IN ('get', 'reschedule', 'cancel') THEN
    RAISE EXCEPTION 'Invalid action.';
  END IF;

  SELECT * INTO v_appt
  FROM public.appointments
  WHERE manage_token = p_manage_token
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appointment not found or this management link is no longer valid.';
  END IF;

  -- Resolve locked company metadata
  IF v_appt.company_id IS NOT NULL THEN
    v_company := public._resolve_bookable_company(v_appt.company_id, NULL);
  END IF;
  IF v_company IS NULL AND v_appt.company_snapshot IS NOT NULL AND (v_appt.company_snapshot->>'name') IS NOT NULL THEN
    v_company := jsonb_build_object(
      'id', v_appt.company_id,
      'name', v_appt.company_snapshot->>'name',
      'address_line1', COALESCE(v_appt.company_snapshot->>'address_line1', ''),
      'address_line2', COALESCE(v_appt.company_snapshot->>'address_line2', ''),
      'city', COALESCE(v_appt.company_snapshot->>'city', ''),
      'state', COALESCE(v_appt.company_snapshot->>'state', ''),
      'zip_code', COALESCE(v_appt.company_snapshot->>'zip_code', ''),
      'phone', v_appt.company_snapshot->>'phone'
    );
  END IF;

  IF v_appt.service_id IS NOT NULL THEN
    SELECT * INTO v_service FROM public.booking_services WHERE id = v_appt.service_id LIMIT 1;
    IF FOUND THEN
      v_allowed_format := v_service.allowed_format;
    END IF;
  END IF;

  SELECT COALESCE(business_timezone, 'America/New_York')
  INTO v_tz
  FROM public.app_settings
  WHERE id = 1;

  v_now_local := now() AT TIME ZONE COALESCE(v_tz, 'America/New_York');
  v_curr_slot_ts := v_appt.appointment_date::timestamp + v_appt.start_time;
  v_curr_dow := EXTRACT(DOW FROM v_appt.appointment_date)::int;

  IF v_appt.company_id IS NOT NULL THEN
    SELECT COALESCE(min_notice_hours, 2)
    INTO v_curr_min_notice
    FROM public.booking_availability
    WHERE company_id = v_appt.company_id AND day_of_week = v_curr_dow
    LIMIT 1;
    IF NOT FOUND THEN
      v_curr_min_notice := 2;
    END IF;
  END IF;

  v_norm_status := lower(trim(COALESCE(v_appt.status, '')));
  IF v_norm_status IN ('cancelled', 'canceled', 'completed', 'no-show', 'noshow', 'no_show') THEN
    v_can_self_manage := false;
    v_cutoff_reason := format('This appointment is marked as %s and can no longer be modified online.', v_appt.status);
  ELSIF v_curr_slot_ts <= v_now_local THEN
    v_can_self_manage := false;
    v_cutoff_reason := 'This appointment time has already passed. Please call 786-486-1750 for assistance.';
  ELSIF v_curr_slot_ts < (v_now_local + (v_curr_min_notice || ' hours')::interval) THEN
    v_can_self_manage := false;
    v_cutoff_reason := format(
      'Online changes are closed within %s hour(s) of your scheduled time. Please call 786-486-1750.',
      v_curr_min_notice
    );
  END IF;

  IF v_action = 'get' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'day_of_week', a.day_of_week,
          'is_open', a.is_open,
          'start_time', to_char(a.start_time, 'HH24:MI'),
          'end_time', to_char(a.end_time, 'HH24:MI'),
          'buffer_minutes', a.buffer_minutes,
          'min_notice_hours', a.min_notice_hours,
          'max_advance_days', a.max_advance_days
        )
        ORDER BY a.day_of_week ASC
      ),
      '[]'::jsonb
    )
    INTO v_availability
    FROM public.booking_availability a
    WHERE a.company_id = v_appt.company_id;

    RETURN jsonb_build_object(
      'found', true,
      'appointment', jsonb_build_object(
        'id', v_appt.id,
        'manage_token', v_appt.manage_token,
        'appointment_date', v_appt.appointment_date,
        'start_time', to_char(v_appt.start_time, 'HH24:MI:SS'),
        'end_time', to_char(v_appt.end_time, 'HH24:MI:SS'),
        'duration_minutes', v_appt.duration_minutes,
        'title', COALESCE(v_appt.title, v_service.name, v_appt.appointment_type),
        'appointment_type', v_appt.appointment_type,
        'service_id', v_appt.service_id,
        'allowed_format', v_allowed_format,
        'meeting_type', COALESCE(v_appt.meeting_type, 'in_person'),
        'status', v_appt.status,
        'client_name', v_appt.client_name,
        'notes', COALESCE(v_appt.notes, ''),
        'company_id', v_appt.company_id,
        'company_snapshot', COALESCE(v_company, v_appt.company_snapshot)
      ),
      'company', v_company,
      'availability', COALESCE(v_availability, '[]'::jsonb),
      'business_timezone', COALESCE(v_tz, 'America/New_York'),
      'min_notice_hours', v_curr_min_notice,
      'can_self_manage', v_can_self_manage,
      'cutoff_reason', v_cutoff_reason
    );
  END IF;

  -- Enforce cutoff before mutating
  IF NOT v_can_self_manage THEN
    RAISE EXCEPTION '%', COALESCE(v_cutoff_reason, 'Self-service changes are not available. Please call 786-486-1750.');
  END IF;

  IF v_action = 'cancel' THEN
    UPDATE public.appointments
    SET
      status = 'Cancelled',
      last_modified_by = v_appt.assigned_to,
      updated_at = now()
    WHERE id = v_appt.id
    RETURNING * INTO v_appt;

    RETURN jsonb_build_object(
      'success', true,
      'action', 'cancel',
      'appointment', jsonb_build_object(
        'id', v_appt.id,
        'manage_token', v_appt.manage_token,
        'appointment_date', v_appt.appointment_date,
        'start_time', to_char(v_appt.start_time, 'HH24:MI:SS'),
        'end_time', to_char(v_appt.end_time, 'HH24:MI:SS'),
        'duration_minutes', v_appt.duration_minutes,
        'title', COALESCE(v_appt.title, v_appt.appointment_type),
        'meeting_type', COALESCE(v_appt.meeting_type, 'in_person'),
        'status', v_appt.status,
        'client_name', v_appt.client_name,
        'company_id', v_appt.company_id
      )
    );
  END IF;

  -- Reschedule flow (strictly Jeanne only)
  IF p_new_date IS NULL OR p_new_start_time IS NULL THEN
    RAISE EXCEPTION 'Please select a new date and time slot.';
  END IF;

  v_new_assigned_to := public._resolve_public_booking_assignee();

  v_new_end_time := (p_new_start_time + (v_appt.duration_minutes || ' minutes')::interval)::time;
  IF p_new_start_time < '06:00:00'::time OR p_new_start_time > '21:00:00'::time OR v_new_end_time > '22:00:00'::time OR v_new_end_time <= p_new_start_time THEN
    RAISE EXCEPTION 'Selected appointment time is outside schedulable hours.';
  END IF;

  v_new_slot_ts := p_new_date::timestamp + p_new_start_time;
  v_new_dow := EXTRACT(DOW FROM p_new_date)::int;

  SELECT EXISTS(SELECT 1 FROM public.booking_availability WHERE company_id = v_appt.company_id)
  INTO v_has_avail_config;

  IF v_has_avail_config THEN
    SELECT * INTO v_new_avail
    FROM public.booking_availability
    WHERE company_id = v_appt.company_id AND day_of_week = v_new_dow
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Appointments are not available on this day of the week.';
    END IF;

    v_is_open := v_new_avail.is_open;
    v_open_start := v_new_avail.start_time;
    v_open_end := v_new_avail.end_time;
    v_buffer_minutes := COALESCE(v_new_avail.buffer_minutes, 0);
    v_min_notice_hours := COALESCE(v_new_avail.min_notice_hours, 2);
    v_max_advance_days := COALESCE(v_new_avail.max_advance_days, 60);
  ELSE
    v_is_open := (v_new_dow BETWEEN 1 AND 5);
    v_open_start := '09:00:00'::time;
    v_open_end := '17:00:00'::time;
    v_buffer_minutes := 0;
    v_min_notice_hours := 2;
    v_max_advance_days := 60;
  END IF;

  IF NOT v_is_open THEN
    RAISE EXCEPTION 'Our office is closed on the selected date.';
  END IF;

  IF p_new_start_time < v_open_start OR v_new_end_time > v_open_end THEN
    RAISE EXCEPTION 'Selected time is outside available booking hours.';
  END IF;

  IF v_new_slot_ts < (v_now_local + (v_min_notice_hours || ' hours')::interval) THEN
    RAISE EXCEPTION 'New appointment time must be at least % hour(s) in advance.', v_min_notice_hours;
  END IF;

  IF p_new_date > (v_now_local::date + v_max_advance_days) THEN
    RAISE EXCEPTION 'Appointments can only be scheduled up to % days in advance.', v_max_advance_days;
  END IF;

  -- Transaction-safe double-booking check locked on (v_new_assigned_to, p_new_date)
  PERFORM pg_advisory_xact_lock(hashtext(v_new_assigned_to::text || ':' || p_new_date::text));

  SELECT EXISTS(
    SELECT 1
    FROM public.appointments a
    WHERE a.assigned_to = v_new_assigned_to
      AND a.id <> v_appt.id
      AND a.appointment_date = p_new_date
      AND lower(trim(COALESCE(a.status, ''))) NOT IN ('cancelled', 'canceled')
      AND (a.start_time - make_interval(mins => v_buffer_minutes)) < v_new_end_time
      AND (a.end_time + make_interval(mins => v_buffer_minutes)) > p_new_start_time
  ) INTO v_conflict_exists;

  IF v_conflict_exists THEN
    RAISE EXCEPTION 'SLOT_UNAVAILABLE: That time slot was just booked. Please select another time.';
  END IF;

  -- Update existing row in place (exclusion constraint no_same_coworker_overlap guards concurrency)
  BEGIN
    UPDATE public.appointments
    SET
      appointment_date = p_new_date,
      start_time = p_new_start_time,
      end_time = v_new_end_time,
      assigned_to = v_new_assigned_to,
      status = 'Rescheduled',
      employee_20min_reminded_at = NULL,
      last_modified_by = v_new_assigned_to,
      updated_at = now()
    WHERE id = v_appt.id
    RETURNING * INTO v_appt;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'SLOT_UNAVAILABLE: That time slot was just booked. Please select another time.';
  END;

  -- Reset day-of reminders to pending for the new date if needed
  v_send_at := (v_appt.appointment_date::text || ' 08:00:00')::timestamp AT TIME ZONE COALESCE(v_tz, 'America/New_York');
  UPDATE public.reminders
  SET
    scheduled_send_at = v_send_at,
    status = CASE
      WHEN recipient_type = 'client' AND COALESCE(trim(v_appt.client_email), '') = '' THEN 'skipped'
      ELSE 'pending'
    END,
    attempted_at = NULL,
    error_details = CASE
      WHEN recipient_type = 'client' AND COALESCE(trim(v_appt.client_email), '') = '' THEN 'No client email on appointment'
      ELSE ''
    END,
    retry_count = 0
  WHERE appointment_id = v_appt.id;

  RETURN jsonb_build_object(
    'success', true,
    'action', 'reschedule',
    'appointment', jsonb_build_object(
      'id', v_appt.id,
      'manage_token', v_appt.manage_token,
      'appointment_date', v_appt.appointment_date,
      'start_time', to_char(v_appt.start_time, 'HH24:MI:SS'),
      'end_time', to_char(v_appt.end_time, 'HH24:MI:SS'),
      'duration_minutes', v_appt.duration_minutes,
      'title', COALESCE(v_appt.title, v_appt.appointment_type),
      'meeting_type', COALESCE(v_appt.meeting_type, 'in_person'),
      'status', v_appt.status,
      'client_name', v_appt.client_name,
      'company_id', v_appt.company_id
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.public_manage_appointment(uuid, text, date, time) TO anon, authenticated;
