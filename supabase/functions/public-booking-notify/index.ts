import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const resendApiKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
const birdApiKey = (Deno.env.get("BIRD_API_KEY") || "").trim();
const birdFromNumber = (Deno.env.get("BIRD_FROM_NUMBER") || "").trim();
const officeAlertEmailEnv = (Deno.env.get("OFFICE_ALERT_EMAIL") || "").trim();
const publicAppUrlEnv = (Deno.env.get("PUBLIC_APP_URL") || "").trim();

const DEFAULT_OFFICE_ADDRESS = "3440 Hollywood Blvd., Ste. 415, Hollywood, FL 33021";
const DEFAULT_OFFICE_PHONE = "786-486-1750";

const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

interface AppointmentRow {
  id: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  appointment_type: string;
  service_id?: string | null;
  title?: string | null;
  meeting_type?: "in_person" | "phone" | string | null;
  booking_source?: string | null;
  manage_token?: string | null;
  client_name: string;
  client_phone: string;
  client_email: string;
  notes: string;
  assigned_to: string;
  customer_id?: string | null;
  company_id?: string | null;
  status: string;
  send_whatsapp?: boolean | null;
  company_snapshot: {
    name?: string;
    address_line1?: string;
    address_line2?: string;
    city?: string;
    state?: string;
    zip_code?: string;
    phone?: string | null;
  } | null;
}

interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  phone?: string | null;
  role?: string;
  status?: string;
  notify_day_of_whatsapp?: boolean | null;
  notify_20min_before?: boolean | null;
}

interface ResolvedStaffUser {
  id: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  notify_day_of_whatsapp: boolean;
  notify_20min_before: boolean;
}

interface UserConfTemplateData {
  userFirstname: string;
  type: string;
  customerName: string;
  date: string;
  time: string;
}

type BookingEvent = "booked" | "rescheduled" | "cancelled";

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function sanitizeHttpOrigin(raw?: string | null): string {
  const candidates = [raw, publicAppUrlEnv];
  for (const cand of candidates) {
    if (!cand) continue;
    try {
      const parsed = new URL(cand.trim());
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed origin
    }
  }
  return "";
}

function escapeHtml(text: string): string {
  return (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime12(timeStr: string): string {
  const [h, m] = (timeStr || "09:00").split(":").map(Number);
  const hour = Number.isFinite(h) ? h : 9;
  const min = Number.isFinite(m) ? m : 0;
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${hour12}:${min.toString().padStart(2, "0")} ${period}`;
}

function formatDateMMDDYYYY(dateStr: string): string {
  const parts = (dateStr || "").split("-");
  if (parts.length === 3) {
    const [y, mo, d] = parts;
    return `${mo.padStart(2, "0")}/${d.padStart(2, "0")}/${y}`;
  }
  return dateStr;
}

function formatDateLong(dateStr: string): string {
  const [y, mo, d] = (dateStr || "").split("-").map(Number);
  if (!y || !mo || !d) return dateStr;
  const date = new Date(y, mo - 1, d);
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function getCompanyLogoUrl(companyName: string | undefined): string {
  const lower = (companyName || "").toLowerCase();
  if (lower.includes("stress free")) {
    return `${supabaseUrl}/storage/v1/object/public/email-assets/stress-free-taxes-logo.png`;
  }
  if (lower.includes("smarter future")) {
    return `${supabaseUrl}/storage/v1/object/public/email-assets/smarter-future-logo.png`;
  }
  if (lower.includes("mb multiservice")) {
    return `${supabaseUrl}/storage/v1/object/public/email-assets/mb-multiservice-logo.png`;
  }
  return `${supabaseUrl}/storage/v1/object/public/email-assets/default-logo.png`;
}

function getNormalizedMeetingKind(appt: AppointmentRow): "phone" | "video" | "in_person" {
  const raw = String(appt.meeting_type || "in_person").trim().toLowerCase();
  if (raw === "phone" || raw === "by_phone" || raw === "phone_call") return "phone";
  if (raw === "video" || raw === "video_call" || raw === "virtual") return "video";
  return "in_person";
}

function formatCompanyAddress(snapshot: AppointmentRow["company_snapshot"]): string {
  if (!snapshot) return DEFAULT_OFFICE_ADDRESS;
  const line1 = [snapshot.address_line1, snapshot.address_line2].filter(Boolean).join(", ").trim();
  const stateZip = [snapshot.state, snapshot.zip_code].filter(Boolean).join(" ").trim();
  const cityStateZip = [snapshot.city, stateZip].filter(Boolean).join(", ").trim();
  const full = [line1, cityStateZip].filter(Boolean).join(", ").trim();
  return full || DEFAULT_OFFICE_ADDRESS;
}

function formatMeetingTypeLabel(appt: AppointmentRow, language = "en"): string {
  const isEs = (language || "en").trim().toLowerCase().startsWith("es");
  const kind = getNormalizedMeetingKind(appt);
  if (kind === "phone") return isEs ? "Por teléfono" : "By Phone";
  if (kind === "video") return isEs ? "Videollamada" : "Video Call";
  return isEs ? "En persona" : "In-Person";
}

function formatAppointmentLocation(appt: AppointmentRow, language = "en"): string {
  const isEs = (language || "en").trim().toLowerCase().startsWith("es");
  const kind = getNormalizedMeetingKind(appt);
  if (kind === "phone") return isEs ? "Por teléfono" : "By Phone";
  if (kind === "video") {
    const rec = appt as unknown as Record<string, unknown>;
    const link = [rec.meeting_link, rec.video_link, rec.virtual_link]
      .find((v) => typeof v === "string" && v.trim().length > 0);
    if (typeof link === "string" && link.trim()) {
      return `Video Call (${link.trim()})`;
    }
    return isEs ? "Videollamada" : "Video Call";
  }
  return formatCompanyAddress(appt.company_snapshot);
}

function isDummyPhoneNumber(phone: string): boolean {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length < 10) return true;
  const last10 = digits.slice(-10);
  if (/^(\d)\1{9}$/.test(last10)) return true;
  if (last10 === "1234567890") return true;
  if (last10 === "0123456789") return true;
  if (/^55501\d{2}$/.test(last10)) return true;
  if (/^000\d{7}$/.test(last10)) return true;
  return false;
}

function extractMissingCol(message: string): string | null {
  const m1 = message.match(/Could not find the '([^']+)' column/i);
  if (m1) return m1[1];
  const m2 = message.match(/column "([^"]+)"(?: of relation "[^"]+")? does not exist/i);
  if (m2) return m2[1];
  const m3 = message.match(/column [a-zA-Z0-9_]+\.([a-zA-Z0-9_]+) does not exist/i);
  if (m3) return m3[1];
  return null;
}

async function insertSentEmail(params: {
  customer_id?: string | null;
  appointment_id?: string | null;
  channel: "email" | "whatsapp";
  recipient_email?: string | null;
  recipient_phone?: string | null;
  recipient_name?: string | null;
  subject: string;
  body: string;
}): Promise<boolean> {
  const payload: Record<string, unknown> = {
    customer_id: params.customer_id || null,
    appointment_id: params.appointment_id || null,
    source_app: "calendar",
    channel: params.channel,
    recipient_email: (params.recipient_email || "").trim().toLowerCase(),
    recipient_phone: params.recipient_phone || null,
    recipient_name: params.recipient_name || null,
    subject: params.subject || "(No Subject)",
    body: params.body || "",
    status: "sent",
    sent_at: new Date().toISOString(),
  };

  for (let i = 0; i < 8; i++) {
    const { error } = await supabase.from("sent_emails").insert(payload);
    if (!error) return true;
    const missing = extractMissingCol(error.message || "");
    if (missing && missing in payload) {
      delete payload[missing];
      continue;
    }
    return false;
  }
  return false;
}

async function logNotificationAttempt(params: {
  appointmentId: string;
  channel: "email" | "sms";
  recipientAddress: string;
  deliveryStatus: "pending" | "sent" | "failed";
  birdMessageId?: string | null;
  errorCode?: string | null;
  errorDescription?: string | null;
  templateSlug?: string | null;
  templateParams?: Record<string, unknown> | null;
  originalMessage: string;
}): Promise<void> {
  try {
    const { error } = await supabase.from("reminder_attempts").insert({
      appointment_id: params.appointmentId,
      channel: params.channel,
      recipient_address: params.recipientAddress || "unknown",
      bird_message_id: params.birdMessageId ?? null,
      delivery_status: params.deliveryStatus,
      error_code: params.errorCode ?? null,
      error_description: params.errorDescription ?? null,
      status_timestamp: new Date().toISOString(),
      template_slug: params.templateSlug ?? null,
      template_params: params.templateParams ?? null,
      original_message: params.originalMessage,
      is_retry: false,
      parent_attempt_id: null,
    });
    if (error) {
      console.error(
        `[public-booking-notify] Failed to insert reminder_attempts row for appointment ${params.appointmentId}:`,
        error.message,
      );
    }
  } catch (err) {
    console.error(
      `[public-booking-notify] Exception inserting reminder_attempts row for appointment ${params.appointmentId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

interface BirdTemplateData {
  firstName: string;
  companyName: string;
  companyAddress: string;
  callbackNumber: string;
  appointmentDate: string;
  appointmentTime: string;
}

function sanitizeTemplateParam(value: string): string {
  return (value || "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function buildUserConfTemplate(
  appt: AppointmentRow,
  serviceName: string,
  staffFullName?: string | null,
): UserConfTemplateData {
  const cleanedStaff = sanitizeTemplateParam(staffFullName || "");
  const userFirstname = cleanedStaff ? cleanedStaff.split(/\s+/)[0] || "Team" : "Team";

  const formatLabel = formatMeetingTypeLabel(appt);
  const categoryLabel = sanitizeTemplateParam(serviceName || appt.title || appt.appointment_type || "");
  const type = categoryLabel && formatLabel
    ? `${categoryLabel} (${formatLabel})`
    : categoryLabel || formatLabel || "Scheduled";

  const customerName = sanitizeTemplateParam(appt.client_name || "") || "Client";
  const date = formatDateMMDDYYYY(appt.appointment_date);
  const time = formatTime12(appt.start_time);

  return {
    userFirstname,
    type,
    customerName,
    date,
    time,
  };
}

async function resolveStaffUser(
  targetUserId: string | null | undefined,
  assignedProfile: ProfileRow | null,
): Promise<ResolvedStaffUser> {
  let profileRec: ProfileRow | null = assignedProfile;
  if (!profileRec && targetUserId) {
    try {
      const { data } = await supabase
        .from("profiles")
        .select("id, full_name, email, phone, role, status, notify_day_of_whatsapp, notify_20min_before")
        .eq("id", targetUserId)
        .maybeSingle<ProfileRow>();
      if (data) profileRec = data;
    } catch {
      // Ignore profile lookup errors
    }
  }

  let appUserRec: Record<string, unknown> | null = null;
  if (targetUserId) {
    try {
      const { data } = await supabase
        .from("app_users")
        .select("*")
        .eq("id", targetUserId)
        .maybeSingle<Record<string, unknown>>();
      if (data) appUserRec = data;
    } catch {
      // Shared table app_users may not exist in all environments
    }
  }

  const lookupEmail = (profileRec?.email || "").trim().toLowerCase();
  if (!appUserRec && lookupEmail) {
    try {
      const { data } = await supabase
        .from("app_users")
        .select("*")
        .ilike("email", lookupEmail)
        .maybeSingle<Record<string, unknown>>();
      if (data) appUserRec = data;
    } catch {
      // Ignore app_users email fallback lookup errors
    }
  }

  const profilePhone = typeof profileRec?.phone === "string" ? profileRec.phone.trim() : "";
  const appUserPhone = typeof appUserRec?.phone === "string" ? appUserRec.phone.trim() : "";

  const resolvedPhone =
    (profilePhone && !isDummyPhoneNumber(profilePhone) ? profilePhone : null) ||
    (appUserPhone && !isDummyPhoneNumber(appUserPhone) ? appUserPhone : null);

  const appUserName =
    (typeof appUserRec?.full_name === "string" && appUserRec.full_name.trim()) ||
    (typeof appUserRec?.name === "string" && appUserRec.name.trim()) ||
    "";

  const fullName = (profileRec?.full_name || appUserName || "").trim();
  const email = (
    profileRec?.email ||
    (typeof appUserRec?.email === "string" ? appUserRec.email : "") ||
    ""
  ).trim();

  return {
    id: targetUserId || profileRec?.id || null,
    full_name: fullName,
    email,
    phone: resolvedPhone,
    notify_day_of_whatsapp: Boolean(profileRec?.notify_day_of_whatsapp ?? appUserRec?.notify_day_of_whatsapp),
    notify_20min_before: Boolean(profileRec?.notify_20min_before ?? appUserRec?.notify_20min_before),
  };
}

async function sendBirdWhatsApp(
  toPhone: string,
  templateData: BirdTemplateData,
): Promise<{ success: boolean; birdMessageId?: string | null; error?: string }> {
  try {
    if (!birdApiKey) {
      return { success: false, error: "BIRD_API_KEY is not configured in edge function secrets." };
    }
    if (!birdFromNumber) {
      return { success: false, error: "BIRD_FROM_NUMBER is not configured in edge function secrets." };
    }
    const e164Pattern = /^\+?[1-9]\d{1,14}$/;
    const normalizedFrom = birdFromNumber.startsWith("+") ? birdFromNumber : `+${birdFromNumber}`;
    if (!e164Pattern.test(normalizedFrom)) {
      return { success: false, error: `BIRD_FROM_NUMBER is not in E.164 format: ${birdFromNumber}` };
    }

    const cleanNumber = toPhone.replace(/\D/g, "");
    const formattedTo = cleanNumber.startsWith("1") ? `+${cleanNumber}` : `+1${cleanNumber}`;

    const res = await fetch("https://us1.platform.bird.com/v1/whatsapp/messages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${birdApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: normalizedFrom,
        to: formattedTo,
        template: {
          slug: "appointment_confirmation",
          language: "en",
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", name: "company_name", text: templateData.companyName },
                { type: "text", name: "first_name", text: templateData.firstName },
                { type: "text", name: "appointment_date", text: templateData.appointmentDate },
                { type: "text", name: "appointment_time", text: templateData.appointmentTime },
                { type: "text", name: "company_address", text: templateData.companyAddress },
                { type: "text", name: "callback_number", text: templateData.callbackNumber },
              ],
            },
          ],
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { success: false, error: `Bird API error (${res.status}): ${errText}` };
    }

    let birdMessageId: string | null = null;
    try {
      const resJson = await res.json();
      birdMessageId = resJson?.id || null;
    } catch {
      // Response was not JSON — proceed without message ID
    }
    return { success: true, birdMessageId };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown Bird API error." };
  }
}

async function sendBirdUserConf(
  toPhone: string,
  templateData: UserConfTemplateData,
): Promise<{ success: boolean; birdMessageId?: string | null; skipped?: boolean; error?: string }> {
  try {
    if (!toPhone || isDummyPhoneNumber(toPhone)) {
      return { success: false, skipped: true, error: "Staff user phone number is missing or invalid." };
    }
    if (!birdApiKey) {
      return { success: false, error: "BIRD_API_KEY is not configured in edge function secrets." };
    }
    if (!birdFromNumber) {
      return { success: false, error: "BIRD_FROM_NUMBER is not configured in edge function secrets." };
    }
    const e164Pattern = /^\+?[1-9]\d{1,14}$/;
    const normalizedFrom = birdFromNumber.startsWith("+") ? birdFromNumber : `+${birdFromNumber}`;
    if (!e164Pattern.test(normalizedFrom)) {
      return { success: false, error: `BIRD_FROM_NUMBER is not in E.164 format: ${birdFromNumber}` };
    }

    const cleanNumber = toPhone.replace(/\D/g, "");
    const formattedTo = cleanNumber.startsWith("1") ? `+${cleanNumber}` : `+1${cleanNumber}`;

    const res = await fetch("https://us1.platform.bird.com/v1/whatsapp/messages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${birdApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: normalizedFrom,
        to: formattedTo,
        template: {
          slug: "userconf",
          language: "en",
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", name: "user_firstname", text: templateData.userFirstname },
                { type: "text", name: "type", text: templateData.type },
                { type: "text", name: "customer_name", text: templateData.customerName },
                { type: "text", name: "date", text: templateData.date },
                { type: "text", name: "time", text: templateData.time },
              ],
            },
          ],
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { success: false, error: `Bird API error (${res.status}): ${errText}` };
    }

    let birdMessageId: string | null = null;
    try {
      const resJson = await res.json();
      birdMessageId = resJson?.id || null;
    } catch {
      // Response was not JSON — proceed without message ID
    }
    return { success: true, birdMessageId };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown Bird API error." };
  }
}

async function sendResendEmail(
  to: string | string[],
  subject: string,
  text: string,
  html: string,
): Promise<{ success: boolean; error?: string }> {
  if (!resendApiKey) {
    return { success: false, error: "RESEND_API_KEY is not configured in edge function secrets." };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "notifications@stressfreetaxes.com",
        to,
        subject,
        text,
        html,
      }),
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        detail = errJson?.message || errJson?.error || JSON.stringify(errJson);
      } catch {
        // Ignore parse error
      }
      return { success: false, error: `Resend API error (${res.status}): ${detail}` };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Network error contacting Resend API.",
    };
  }
}

function buildEmailShell(innerContent: string, companyName: string, logoUrl: string): string {
  const isSmarter = companyName.toLowerCase().includes("smarter future");
  const headerBrand = isSmarter
    ? `<div style="display:inline-block;padding:10px 20px;border-radius:10px;background:linear-gradient(135deg,#0f766e 0%,#0284c7 100%);color:#ffffff;font-size:18px;font-weight:700;letter-spacing:-0.01em;">${escapeHtml(companyName)}</div>`
    : `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(companyName)}" style="max-height:60px;max-width:260px;height:auto;width:auto;display:inline-block;" />`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(companyName)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(15,23,42,0.06);">
          <tr>
            <td style="padding:28px 40px 20px;text-align:center;background-color:#ffffff;">
              ${headerBrand}
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px;background-color:#ffffff;">
              <div style="height:4px;background:linear-gradient(90deg,#0f766e 0%,#0284c7 55%,#10b981 100%);border-radius:2px;"></div>
            </td>
          </tr>
          ${innerContent}
        </table>
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
          <tr>
            <td style="padding:18px 16px 0;text-align:center;">
              <p style="margin:0;font-size:11px;color:#94a3b8;line-height:1.5;">This is an automated appointment notification from ${escapeHtml(companyName)}.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildClientEmailContent(params: {
  appt: AppointmentRow;
  serviceName: string;
  event: BookingEvent;
  manageUrl: string;
}) {
  const { appt, serviceName, event, manageUrl } = params;
  const company = appt.company_snapshot;
  const companyName = company?.name || "Stress Free Taxes";
  const officeAddress = formatCompanyAddress(company);
  const officePhone = company?.phone || DEFAULT_OFFICE_PHONE;
  const meetingKind = getNormalizedMeetingKind(appt);
  const isInPerson = meetingKind === "in_person";
  const isPhone = meetingKind === "phone";
  const badgeText = formatMeetingTypeLabel(appt);
  const locationStr = formatAppointmentLocation(appt);
  const formatLabel = isInPerson ? `${badgeText} (${locationStr})` : badgeText;
  const dateMMDD = formatDateMMDDYYYY(appt.appointment_date);
  const dateLong = formatDateLong(appt.appointment_date);
  const timeRange = `${formatTime12(appt.start_time)} – ${formatTime12(appt.end_time)}`;

  const subjectPrefix =
    event === "rescheduled"
      ? "Appointment Rescheduled"
      : event === "cancelled"
        ? "Appointment Cancelled"
        : "Appointment Confirmation";
  const subject = `${subjectPrefix} – ${companyName}`;

  const headline =
    event === "rescheduled"
      ? "Your appointment has been rescheduled"
      : event === "cancelled"
        ? "Your appointment has been cancelled"
        : "Your appointment is confirmed";

  const intro =
    event === "rescheduled"
      ? `Your appointment with <strong style="color:#0f172a;">${escapeHtml(companyName)}</strong> has been updated to your new date and time.`
      : event === "cancelled"
        ? `Your appointment with <strong style="color:#0f172a;">${escapeHtml(companyName)}</strong> has been cancelled as requested.`
        : `Thank you for booking online with <strong style="color:#0f172a;">${escapeHtml(companyName)}</strong>. Here are your confirmed details:`;

  const badgeBg = event === "cancelled" ? "#fef2f2" : isInPerson ? "#ecfdf5" : "#f0f9ff";
  const badgeColor = event === "cancelled" ? "#b91c1c" : isInPerson ? "#047857" : "#0369a1";

  const plainLines = [
    `Hello ${appt.client_name},`,
    "",
    event === "rescheduled"
      ? `Your appointment with ${companyName} has been rescheduled.`
      : event === "cancelled"
        ? `Your appointment with ${companyName} has been cancelled.`
        : `Your appointment with ${companyName} is confirmed.`,
    "",
    `Service: ${serviceName}`,
    `Format: ${formatLabel}`,
    `Location: ${locationStr}`,
    `Date: ${dateMMDD} (${dateLong})`,
    `Time: ${timeRange}`,
    "",
    ...(event !== "cancelled" && manageUrl
      ? [`Need to reschedule or cancel? Manage your appointment here: ${manageUrl}`, ""]
      : []),
    `Questions? Call our office at ${officePhone}.`,
    `— ${companyName}`,
  ];

  const innerContent = `
          <tr>
            <td style="padding:32px 40px 8px;">
              <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#0f766e;text-transform:uppercase;letter-spacing:0.08em;">${escapeHtml(subjectPrefix)}</p>
              <h1 style="margin:0;font-size:22px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(headline)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 40px 24px;">
              <p style="margin:0;font-size:15px;color:#475569;line-height:1.6;">Hello <strong style="color:#0f172a;">${escapeHtml(appt.client_name)}</strong>, ${intro}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
                <tr>
                  <td style="padding:22px 24px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="padding-bottom:14px;">
                          <p style="margin:0 0 4px;font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Service</p>
                          <p style="margin:0;font-size:15px;color:#0f172a;font-weight:600;">${escapeHtml(serviceName)}</p>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:14px 0;border-top:1px solid #e2e8f0;">
                          <p style="margin:0 0 6px;font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Meeting Format</p>
                          <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:${badgeBg};color:${badgeColor};font-size:13px;font-weight:600;">${escapeHtml(badgeText)}</span>
                          <p style="margin:6px 0 0;font-size:13px;color:#475569;">${escapeHtml(isPhone ? `${locationStr} — We will call you at your scheduled appointment time.` : locationStr)}</p>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:14px 0;border-top:1px solid #e2e8f0;">
                          <p style="margin:0 0 4px;font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Date</p>
                          <p style="margin:0;font-size:15px;color:#0f172a;font-weight:600;">${escapeHtml(dateMMDD)} <span style="font-weight:400;color:#64748b;font-size:13px;">(${escapeHtml(dateLong)})</span></p>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding-top:14px;border-top:1px solid #e2e8f0;">
                          <p style="margin:0 0 4px;font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Time</p>
                          <p style="margin:0;font-size:15px;color:#0f172a;font-weight:600;">${escapeHtml(timeRange)}</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${event !== "cancelled" && manageUrl ? `
          <tr>
            <td style="padding:0 40px 28px;text-align:center;">
              <a href="${escapeHtml(manageUrl)}" style="display:inline-block;padding:13px 26px;background-color:#0f766e;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:10px;">
                Reschedule or Cancel Appointment
              </a>
              <p style="margin:10px 0 0;font-size:12px;color:#64748b;">Or call us at ${escapeHtml(officePhone)} if you need immediate assistance.</p>
            </td>
          </tr>` : `
          <tr>
            <td style="padding:0 40px 28px;">
              <p style="margin:0;font-size:14px;color:#475569;">Need to book a new appointment or have questions? Call our office at <strong>${escapeHtml(officePhone)}</strong>.</p>
            </td>
          </tr>`}
          <tr>
            <td style="padding:20px 40px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;">
              <p style="margin:0 0 4px;font-size:13px;font-weight:600;color:#334155;">${escapeHtml(companyName)}</p>
              <p style="margin:0;font-size:12px;color:#64748b;">${escapeHtml(isInPerson ? officeAddress : locationStr)} · ${escapeHtml(officePhone)}</p>
            </td>
          </tr>`;

  return {
    subject,
    text: plainLines.join("\n"),
    html: buildEmailShell(innerContent, companyName, getCompanyLogoUrl(companyName)),
  };
}

function buildOfficeAlertContent(params: {
  appt: AppointmentRow;
  serviceName: string;
  event: BookingEvent;
}) {
  const { appt, serviceName, event } = params;
  const company = appt.company_snapshot;
  const companyName = company?.name || "Office";
  const meetingKind = getNormalizedMeetingKind(appt);
  const formatBadge = formatMeetingTypeLabel(appt);
  const locationStr = formatAppointmentLocation(appt);
  const formatLabel = meetingKind === "in_person" ? `${formatBadge} (${locationStr})` : formatBadge;
  const dateMMDD = formatDateMMDDYYYY(appt.appointment_date);
  const timeRange = `${formatTime12(appt.start_time)} – ${formatTime12(appt.end_time)}`;

  const actionTag =
    event === "rescheduled"
      ? "Web Reschedule"
      : event === "cancelled"
        ? "Web Cancellation"
        : "New Web Booking";

  const subject = `${actionTag}: ${appt.client_name} – ${dateMMDD} at ${formatTime12(appt.start_time)}`;

  const plainLines = [
    `${actionTag} (${companyName})`,
    "",
    `Client: ${appt.client_name}`,
    `Phone: ${appt.client_phone}`,
    `Email: ${appt.client_email || "N/A"}`,
    `Service: ${serviceName}`,
    `Format: ${formatLabel}`,
    `Date: ${dateMMDD}`,
    `Time: ${timeRange}`,
    appt.notes ? `Notes: ${appt.notes}` : "",
  ].filter(Boolean);

  const innerContent = `
          <tr>
            <td style="padding:28px 40px 8px;">
              <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:#0284c7;text-transform:uppercase;letter-spacing:0.08em;">Office Alert · ${escapeHtml(companyName)}</p>
              <h1 style="margin:0;font-size:20px;font-weight:700;color:#0f172a;">${escapeHtml(actionTag)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:12px 40px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f9ff;border:1px solid #bae6fd;border-radius:12px;">
                <tr>
                  <td style="padding:20px 24px;font-size:14px;color:#0f172a;line-height:1.6;">
                    <p style="margin:0 0 6px;"><strong>Client:</strong> ${escapeHtml(appt.client_name)}</p>
                    <p style="margin:0 0 6px;"><strong>Phone:</strong> ${escapeHtml(appt.client_phone)}</p>
                    <p style="margin:0 0 6px;"><strong>Email:</strong> ${escapeHtml(appt.client_email || "N/A")}</p>
                    <p style="margin:0 0 6px;"><strong>Service:</strong> ${escapeHtml(serviceName)}</p>
                    <p style="margin:0 0 6px;"><strong>Format:</strong> ${escapeHtml(formatLabel)}</p>
                    <p style="margin:0 0 6px;"><strong>Date:</strong> ${escapeHtml(dateMMDD)}</p>
                    <p style="margin:0;"><strong>Time:</strong> ${escapeHtml(timeRange)}</p>
                    ${appt.notes ? `<p style="margin:10px 0 0;padding-top:10px;border-top:1px solid #bae6fd;"><strong>Notes:</strong> ${escapeHtml(appt.notes)}</p>` : ""}
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;

  return {
    subject,
    text: plainLines.join("\n"),
    html: buildEmailShell(innerContent, companyName, getCompanyLogoUrl(companyName)),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => null);
    const manageToken = typeof body?.manage_token === "string" ? body.manage_token.trim() : "";
    const eventRaw = typeof body?.event === "string"
      ? body.event.trim().toLowerCase()
      : typeof body?.action === "string"
        ? body.action.trim().toLowerCase()
        : "booked";
    const event: BookingEvent =
      eventRaw === "rescheduled" || eventRaw === "cancelled" ? eventRaw : "booked";

    if (!manageToken || !isUuid(manageToken)) {
      return new Response(
        JSON.stringify({ status: "failed", error: "Invalid manage_token." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: appt, error: apptErr } = await supabase
      .from("appointments")
      .select("*")
      .eq("manage_token", manageToken)
      .maybeSingle<AppointmentRow>();

    if (apptErr || !appt) {
      return new Response(
        JSON.stringify({ status: "failed", error: "Appointment not found." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let serviceName = appt.title || appt.appointment_type;
    if (appt.service_id) {
      const { data: svc } = await supabase
        .from("booking_services")
        .select("name")
        .eq("id", appt.service_id)
        .maybeSingle<{ name: string }>();
      if (svc?.name) serviceName = svc.name;
    }

    const origin = sanitizeHttpOrigin(body?.app_origin) || sanitizeHttpOrigin(req.headers.get("origin"));
    const manageUrl = origin ? `${origin}/book/manage?token=${appt.manage_token}` : "";

    // Collect deduplicated office alert recipients: OFFICE_ALERT_EMAIL, active admins, assigned coworker
    const officeRecipients = new Set<string>();
    if (officeAlertEmailEnv) {
      for (const addr of officeAlertEmailEnv.split(/[,;]+/)) {
        const cleaned = addr.trim().toLowerCase();
        if (cleaned) officeRecipients.add(cleaned);
      }
    } else {
      console.warn(
        `[public-booking-notify] OFFICE_ALERT_EMAIL secret is not configured for appointment ${appt.id}; falling back to active admin/assigned staff emails.`,
      );
    }

    const { data: officeProfiles, error: officeProfilesErr } = await supabase
      .from("profiles")
      .select("id, full_name, email, phone, role, status, notify_day_of_whatsapp, notify_20min_before")
      .eq("status", "active");

    if (officeProfilesErr) {
      console.error(
        `[public-booking-notify] Failed to query active profiles for appointment ${appt.id}:`,
        officeProfilesErr.message,
      );
    }

    let assignedProfile: ProfileRow | null = null;
    for (const p of (officeProfiles || []) as ProfileRow[]) {
      if (p.id === appt.assigned_to) {
        assignedProfile = p;
      }
      if (!p.email) continue;
      if (p.role === "admin" || p.id === appt.assigned_to) {
        officeRecipients.add(p.email.trim().toLowerCase());
      }
    }

    const recipientList = Array.from(officeRecipients).filter(Boolean);

    // Check customer-level WhatsApp opt-out if linked
    let customerAllowWhatsapp = appt.send_whatsapp !== false;
    if (appt.customer_id && customerAllowWhatsapp) {
      try {
        const { data: custRec } = await supabase
          .from("customers")
          .select("send_whatsapp")
          .eq("id", appt.customer_id)
          .maybeSingle<{ send_whatsapp: boolean | null }>();
        if (custRec?.send_whatsapp === false) {
          customerAllowWhatsapp = false;
        }
      } catch {
        // Ignore lookup error
      }
    }

    // Run Resend emails and Bird WhatsApp independently so failures never block one another
    const clientEmailTask = async (): Promise<{ sent: boolean; error?: string }> => {
      const targetEmail = (appt.client_email || "").trim().toLowerCase();
      if (!targetEmail) {
        console.warn(`[public-booking-notify] Skipping client email for appointment ${appt.id}: client_email is empty.`);
        return { sent: false, error: "Client email address is missing on appointment." };
      }
      const clientEmail = buildClientEmailContent({
        appt,
        serviceName,
        event,
        manageUrl,
      });
      const res = await sendResendEmail(
        targetEmail,
        clientEmail.subject,
        clientEmail.text,
        clientEmail.html,
      );
      if (res.success) {
        await insertSentEmail({
          customer_id: appt.customer_id || null,
          appointment_id: appt.id,
          channel: "email",
          recipient_email: targetEmail,
          recipient_phone: appt.client_phone || null,
          recipient_name: appt.client_name,
          subject: clientEmail.subject,
          body: clientEmail.text,
        });
      } else {
        console.error(
          `[public-booking-notify] Client ${event} email failed for appointment ${appt.id} (${targetEmail}): ${res.error}`,
        );
        await logNotificationAttempt({
          appointmentId: appt.id,
          channel: "email",
          recipientAddress: targetEmail,
          deliveryStatus: "failed",
          errorCode: !resendApiKey ? "MISSING_RESEND_API_KEY" : "RESEND_ERROR",
          errorDescription: res.error || "Unknown Resend email failure.",
          templateSlug: `public_booking_${event}_client_email`,
          originalMessage: `Client ${event} email (${clientEmail.subject}) to ${targetEmail}`,
        });
      }
      return { sent: res.success, error: res.error };
    };

    const officeAlertTask = async (): Promise<{ sent: boolean; error?: string }> => {
      if (recipientList.length === 0) {
        const missingMsg = !officeAlertEmailEnv
          ? "OFFICE_ALERT_EMAIL is not configured and no active admin or assigned staff email was found."
          : "No valid office alert email recipients were found.";
        console.error(`[public-booking-notify] Office alert skipped for appointment ${appt.id}: ${missingMsg}`);
        await logNotificationAttempt({
          appointmentId: appt.id,
          channel: "email",
          recipientAddress: officeAlertEmailEnv || "OFFICE_ALERT_EMAIL_MISSING",
          deliveryStatus: "failed",
          errorCode: !officeAlertEmailEnv ? "MISSING_OFFICE_ALERT_EMAIL" : "NO_OFFICE_RECIPIENTS",
          errorDescription: missingMsg,
          templateSlug: `public_booking_${event}_office_alert`,
          originalMessage: `Office alert email (${event}) for ${appt.client_name} failed: ${missingMsg}`,
        });
        return { sent: false, error: missingMsg };
      }
      const officeEmail = buildOfficeAlertContent({ appt, serviceName, event });
      const res = await sendResendEmail(
        recipientList,
        officeEmail.subject,
        officeEmail.text,
        officeEmail.html,
      );
      if (!res.success) {
        console.error(
          `[public-booking-notify] Office alert email failed for appointment ${appt.id} (${recipientList.join(", ")}): ${res.error}`,
        );
        await logNotificationAttempt({
          appointmentId: appt.id,
          channel: "email",
          recipientAddress: recipientList.join(", "),
          deliveryStatus: "failed",
          errorCode: !resendApiKey ? "MISSING_RESEND_API_KEY" : "RESEND_ERROR",
          errorDescription: res.error || "Unknown Resend office alert failure.",
          templateSlug: `public_booking_${event}_office_alert`,
          originalMessage: `Office alert email (${officeEmail.subject}) to ${recipientList.join(", ")}`,
        });
      }
      return { sent: res.success, error: res.error };
    };

    const whatsappTask = async (): Promise<{
      sent: boolean;
      error?: string;
      birdMessageId?: string | null;
    }> => {
      // Only send approved appointment_confirmation template on booked/rescheduled
      if (event === "cancelled") {
        return { sent: false };
      }
      if (!customerAllowWhatsapp || !appt.client_phone || isDummyPhoneNumber(appt.client_phone)) {
        return { sent: false };
      }

      const company = appt.company_snapshot;
      const companyName = company?.name || "Stress Free Taxes";
      const locationStr = formatAppointmentLocation(appt);
      const formatLabel = formatMeetingTypeLabel(appt);
      const firstName = (appt.client_name || "Client").trim().split(/\s+/)[0] || "Client";
      const appointmentDate = formatDateMMDDYYYY(appt.appointment_date);
      const appointmentTime = formatTime12(appt.start_time);
      const callbackNumber = assignedProfile?.phone || company?.phone || DEFAULT_OFFICE_PHONE;

      const locationParts = [
        `${locationStr} (${serviceName})`,
        manageUrl ? `Manage: ${manageUrl}` : "",
      ].filter(Boolean);

      const templateData: BirdTemplateData = {
        firstName,
        companyName,
        companyAddress: locationParts.join(" | "),
        callbackNumber,
        appointmentDate,
        appointmentTime,
      };

      const actionLabel = event === "rescheduled" ? "reschedule" : "confirmation";
      const originalMessage = `WhatsApp appointment ${actionLabel} (${formatLabel} – ${serviceName}) to ${appt.client_name} for ${appointmentDate} at ${appointmentTime}${manageUrl ? ` (${manageUrl})` : ""}`;
      const templateParams = {
        company_name: templateData.companyName,
        first_name: templateData.firstName,
        appointment_date: templateData.appointmentDate,
        appointment_time: templateData.appointmentTime,
        company_address: templateData.companyAddress,
        callback_number: templateData.callbackNumber,
      };

      const waRes = await sendBirdWhatsApp(appt.client_phone, templateData);
      if (!waRes.success) {
        console.error(
          `[public-booking-notify] Client WhatsApp failed for appointment ${appt.id} (${appt.client_phone}): ${waRes.error}`,
        );
        await logNotificationAttempt({
          appointmentId: appt.id,
          channel: "sms",
          recipientAddress: appt.client_phone,
          deliveryStatus: "failed",
          errorCode: !birdApiKey || !birdFromNumber ? "MISSING_BIRD_CONFIG" : "BIRD_API_ERROR",
          errorDescription: waRes.error || "Unknown Bird WhatsApp failure.",
          templateSlug: "appointment_confirmation",
          templateParams,
          originalMessage,
        });
        return { sent: false, error: waRes.error };
      }

      await logNotificationAttempt({
        appointmentId: appt.id,
        channel: "sms",
        recipientAddress: appt.client_phone,
        deliveryStatus: "pending",
        birdMessageId: waRes.birdMessageId || null,
        templateSlug: "appointment_confirmation",
        templateParams,
        originalMessage,
      });

      const subjectPrefix =
        event === "rescheduled"
          ? "WhatsApp Appointment Rescheduled"
          : "WhatsApp Appointment Confirmation";

      await insertSentEmail({
        customer_id: appt.customer_id || null,
        appointment_id: appt.id,
        channel: "whatsapp",
        recipient_email: appt.client_email || "",
        recipient_phone: appt.client_phone,
        recipient_name: appt.client_name,
        subject: `${subjectPrefix} – ${companyName}`,
        body: originalMessage,
      });

      return { sent: true, birdMessageId: waRes.birdMessageId || null };
    };

    const staffWhatsappTask = async (): Promise<{
      sent: boolean;
      error?: string;
      birdMessageId?: string | null;
    }> => {
      if (event === "cancelled") {
        return { sent: false };
      }

      const resolvedStaff = await resolveStaffUser(appt.assigned_to, assignedProfile);
      const whatsappEnabled =
        appt.send_whatsapp !== false ||
        resolvedStaff.notify_day_of_whatsapp ||
        resolvedStaff.notify_20min_before;

      if (!whatsappEnabled || !resolvedStaff.phone || isDummyPhoneNumber(resolvedStaff.phone)) {
        return { sent: false };
      }

      const userConfData = buildUserConfTemplate(appt, serviceName, resolvedStaff.full_name);
      const actionLabel = event === "rescheduled" ? "reschedule" : "confirmation";
      const originalMessage = `WhatsApp staff ${actionLabel} (userconf) to ${resolvedStaff.full_name || userConfData.userFirstname} for ${userConfData.customerName} on ${userConfData.date} at ${userConfData.time}`;
      const templateParams = {
        user_firstname: userConfData.userFirstname,
        type: userConfData.type,
        customer_name: userConfData.customerName,
        date: userConfData.date,
        time: userConfData.time,
      };

      const waRes = await sendBirdUserConf(resolvedStaff.phone, userConfData);
      if (!waRes.success) {
        if (!waRes.skipped) {
          console.error(
            `[public-booking-notify] Staff WhatsApp failed for appointment ${appt.id} (${resolvedStaff.phone}): ${waRes.error}`,
          );
          await logNotificationAttempt({
            appointmentId: appt.id,
            channel: "sms",
            recipientAddress: resolvedStaff.phone,
            deliveryStatus: "failed",
            errorCode: !birdApiKey || !birdFromNumber ? "MISSING_BIRD_CONFIG" : "BIRD_API_ERROR",
            errorDescription: waRes.error || "Unknown Bird staff WhatsApp failure.",
            templateSlug: "userconf",
            templateParams,
            originalMessage,
          });
        }
        return { sent: false, error: waRes.error };
      }

      await logNotificationAttempt({
        appointmentId: appt.id,
        channel: "sms",
        recipientAddress: resolvedStaff.phone,
        deliveryStatus: "pending",
        birdMessageId: waRes.birdMessageId || null,
        templateSlug: "userconf",
        templateParams,
        originalMessage,
      });

      await insertSentEmail({
        customer_id: null,
        appointment_id: appt.id,
        channel: "whatsapp",
        recipient_email: resolvedStaff.email || "",
        recipient_phone: resolvedStaff.phone,
        recipient_name: resolvedStaff.full_name || userConfData.userFirstname,
        subject: `WhatsApp Staff ${event === "rescheduled" ? "Reschedule" : "Confirmation"} (userconf) – ${userConfData.customerName}`,
        body: originalMessage,
      });

      return { sent: true, birdMessageId: waRes.birdMessageId || null };
    };

    const [clientSettled, officeSettled, whatsappSettled, staffWhatsappSettled] = await Promise.allSettled([
      clientEmailTask(),
      officeAlertTask(),
      whatsappTask(),
      staffWhatsappTask(),
    ]);

    const clientEmailSent =
      clientSettled.status === "fulfilled" ? clientSettled.value.sent : false;
    const clientEmailError =
      clientSettled.status === "fulfilled"
        ? clientSettled.value.error
        : clientSettled.reason instanceof Error
          ? clientSettled.reason.message
          : "Client email failed.";

    const officeAlertSent =
      officeSettled.status === "fulfilled" ? officeSettled.value.sent : false;
    const officeAlertError =
      officeSettled.status === "fulfilled"
        ? officeSettled.value.error
        : officeSettled.reason instanceof Error
          ? officeSettled.reason.message
          : "Office alert email failed.";

    const whatsappSent =
      whatsappSettled.status === "fulfilled" ? whatsappSettled.value.sent : false;
    const whatsappError =
      whatsappSettled.status === "fulfilled"
        ? whatsappSettled.value.error
        : whatsappSettled.reason instanceof Error
          ? whatsappSettled.reason.message
          : "WhatsApp notification failed.";
    const birdMessageId =
      whatsappSettled.status === "fulfilled" ? whatsappSettled.value.birdMessageId || null : null;

    const staffWhatsappSent =
      staffWhatsappSettled.status === "fulfilled" ? staffWhatsappSettled.value.sent : false;
    const staffWhatsappError =
      staffWhatsappSettled.status === "fulfilled"
        ? staffWhatsappSettled.value.error
        : staffWhatsappSettled.reason instanceof Error
          ? staffWhatsappSettled.reason.message
          : "Staff WhatsApp notification failed.";

    const emailSent = clientEmailSent || officeAlertSent;
    const anySuccess = emailSent || whatsappSent || staffWhatsappSent;
    const anyError = Boolean(clientEmailError || officeAlertError || whatsappError || staffWhatsappError);
    const overallStatus = !anySuccess ? "failed" : anyError ? "partial" : "sent";

    return new Response(
      JSON.stringify({
        status: overallStatus,
        emailSent,
        whatsappSent,
        staffWhatsappSent,
        client_email_sent: clientEmailSent,
        office_alert_sent: officeAlertSent,
        whatsapp_sent: whatsappSent,
        staff_whatsapp_sent: staffWhatsappSent,
        client_email_error: clientEmailError,
        office_alert_error: officeAlertError,
        office_alert_warning: !officeAlertEmailEnv
          ? "OFFICE_ALERT_EMAIL secret is not configured."
          : undefined,
        whatsapp_error: whatsappError,
        staff_whatsapp_error: staffWhatsappError,
        bird_message_id: birdMessageId,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[public-booking-notify] Unhandled exception:", err instanceof Error ? err.message : err);
    return new Response(
      JSON.stringify({
        status: "failed",
        emailSent: false,
        whatsappSent: false,
        error: err instanceof Error ? err.message : "Unknown error in public-booking-notify.",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
