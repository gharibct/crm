import { CalendarDays, CircleMinus, Mail, MapPin, MessageSquare, Phone, Users, Video, type LucideIcon } from "lucide-react";

// Icon and colours per activity type on the timeline (UX redesign: one `--act-*` hue per type).
// Activity types are an Administrator-maintained list, so this matches on the label's wording (seeded:
// Customer / Prospect Visit, Phone Call, Virtual Meeting, Email, Messaging, Internal Meeting, Event / Conference,
// Other); a renamed or added type that matches nothing gets the neutral "other" style. Order matters, as in the
// design: the first match wins ("Internal Meeting" before "Meeting"; a plain meeting takes the visit hue).

export type ActivityTypeStyle = { Icon: LucideIcon; tile: string };

const RULES: [RegExp, ActivityTypeStyle][] = [
  [/call|phone/i, { Icon: Phone, tile: "bg-act-call-bg text-act-call" }],
  [/e-?mail/i, { Icon: Mail, tile: "bg-act-email-bg text-act-email" }],
  [/messag|chat|whatsapp|sms/i, { Icon: MessageSquare, tile: "bg-act-message-bg text-act-message" }],
  [/virtual|video|online/i, { Icon: Video, tile: "bg-act-online-bg text-act-online" }],
  [/visit/i, { Icon: MapPin, tile: "bg-act-visit-bg text-act-visit" }],
  [/internal/i, { Icon: Users, tile: "bg-act-internal-bg text-act-internal" }],
  [/meeting/i, { Icon: CalendarDays, tile: "bg-act-visit-bg text-act-visit" }],
  [/event|conference|webinar/i, { Icon: CalendarDays, tile: "bg-act-event-bg text-act-event" }],
];

export function activityTypeStyle(label: string): ActivityTypeStyle {
  return RULES.find(([re]) => re.test(label))?.[1] ?? { Icon: CircleMinus, tile: "bg-act-other-bg text-act-other" };
}

// Opening words of the automatic subject ("Call with Layla Nasser – Proposal Discussion"),
// matched on the type's wording like the styles above. The user can edit the result.
const PHRASES: [RegExp, string][] = [
  [/call|phone/i, "Call with"],
  [/e-?mail/i, "Email with"],
  [/messag|chat|whatsapp|sms/i, "Messages with"],
  [/virtual|video|online/i, "Online meeting with"],
  [/visit/i, "Visit with"],
  [/internal/i, "Internal meeting about"],
  [/meeting/i, "Meeting with"],
  [/event|conference|webinar/i, "Met at an event:"],
];

export function subjectPhrase(label: string): string {
  return PHRASES.find(([re]) => re.test(label))?.[1] ?? (label ? `${label} with` : "Activity with");
}

/** Review A2: a timeline title from the type and the people met ("Call with Tan Wei Ming"),
 *  falling back to the account; the purpose shows as its own chip, so it isn't repeated here. */
export function activityTitle(typeLabel: string, contactNames: string[], accountName: string): string {
  const [first, second, ...rest] = contactNames;
  const who = !first ? accountName : !second ? first : rest.length ? `${first}, ${second} +${rest.length}` : `${first} and ${second}`;
  return `${subjectPhrase(typeLabel)} ${who || "the customer"}`;
}
