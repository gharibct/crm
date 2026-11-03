import { CalendarDays, Mail, MapPin, MessageSquare, Phone, StickyNote, Ticket, Users, Video, type LucideIcon } from "lucide-react";

// Icon and tile colours per activity type on the timeline (redesign 2026-11).
// Activity types are an Administrator-maintained list, so this matches on the
// label's wording (seeded: Customer / Prospect Visit, Phone Call, Virtual Meeting,
// Email, Messaging, Internal Meeting, Event / Conference, Other); a renamed or added
// type that matches nothing gets the neutral note style. Order matters: the first
// match wins ("Internal Meeting" before "Meeting").

export type ActivityTypeStyle = { Icon: LucideIcon; tile: string };

const CALL = "bg-activity-call-bg text-activity-call-fg";
const EMAIL = "bg-activity-email-bg text-activity-email-fg";
const MEETING = "bg-activity-meeting-bg text-activity-meeting-fg";
const NOTE = "bg-activity-note-bg text-activity-note-fg";
const EVENT = "bg-activity-reminder-bg text-activity-reminder-fg";

const RULES: [RegExp, ActivityTypeStyle][] = [
  [/call|phone/i, { Icon: Phone, tile: CALL }],
  [/e-?mail/i, { Icon: Mail, tile: EMAIL }],
  [/messag|chat|whatsapp|sms/i, { Icon: MessageSquare, tile: EMAIL }],
  [/virtual|video|online/i, { Icon: Video, tile: MEETING }],
  [/visit/i, { Icon: MapPin, tile: MEETING }],
  [/internal/i, { Icon: Users, tile: NOTE }],
  [/meeting/i, { Icon: CalendarDays, tile: MEETING }],
  [/event|conference|webinar/i, { Icon: Ticket, tile: EVENT }],
];

export function activityTypeStyle(label: string): ActivityTypeStyle {
  return RULES.find(([re]) => re.test(label))?.[1] ?? { Icon: StickyNote, tile: NOTE };
}
