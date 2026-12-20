"""Reading an incoming email: is the sender real, what did they write, is it CONFIRM or CANCEL. No model here."""

import re

from app.core.config import settings
from app.services.channels.email.graph import Mail

_REPLY = re.compile(r"^\s*(re|aw|sv|antw)\s*:", re.I)
_PREFIXES = re.compile(r"^\s*((re|fw|fwd|aw|wg|sv|antw)\s*:\s*)+", re.I)
# Where a mail client starts quoting the message it answers.
_QUOTE = re.compile(
    r"^\s*(-{2,}\s*original message\s*-{2,}|_{10,}|on .{5,200}\bwrote:|from:\s.+|>.*)\s*$", re.I | re.M)
_SIGNATURE = re.compile(r"^\s*(--|(best|kind|warm)?\s*regards|thanks( (and|&) regards)?|thank you|cheers|sent from my .*)[\s,.!]*$", re.I | re.M)
_COMMAND = re.compile(r"^\W*(confirm|cancel)(?:ed)?\b(.*)$", re.I | re.S)
_POLITE = re.compile(r"(\b(please|pls|it|this|that|all|the|draft|and|save|thanks|thank you|ok|yes)\b|[\s.,!*])*", re.I)


def is_automatic(mail: Mail) -> bool:
    """Out-of-office replies, bounces, lists: never answered, or two robots write to each other forever."""
    auto, precedence = (mail.header("auto-submitted") or "no").lower(), (mail.header("precedence") or "").lower()
    return (not auto.startswith("no") or precedence in ("bulk", "list", "junk", "auto_reply") or not mail.sender
            or mail.sender == settings.mail_mailbox.strip().lower())


def sender_verified(mail: Mail) -> bool:
    """From an allowed domain, and SPF, DKIM and DMARC all passed for that domain, as our own mail server noted it."""
    domain = mail.sender.rpartition("@")[2]
    if mail.on_behalf or not domain or domain not in settings.mail_domain_list:
        return False
    results = (mail.header("authentication-results") or "").lower()
    if not all(re.search(rf"\b{check}=pass\b", results) for check in ("spf", "dkim", "dmarc")):
        return False
    checked = re.search(r"header\.from=([^\s;]+)", results)  # DMARC's verdict is about this domain
    return checked is not None and checked.group(1) == domain


def own_text(mail: Mail) -> str:
    """What the sender wrote: without the quoted history when it is a reply; a forwarded email is the message itself."""
    text = mail.body.replace("\r\n", "\n").replace("\xa0", " ")
    if _REPLY.match(mail.subject) and (quoted := _QUOTE.search(text)):
        text = text[:quoted.start()]
    return re.sub(r"\n{3,}", "\n\n", text).strip()[:settings.mail_max_body_chars]


def subject_text(mail: Mail) -> str:
    return _PREFIXES.sub("", mail.subject).strip()


def question_text(mail: Mail) -> str:
    """A question without the signature; the subject when the body is empty."""
    text = own_text(mail)
    if cut := _SIGNATURE.search(text):
        text = text[:cut.start()]
    return text.strip() or subject_text(mail)


def message_text(mail: Mail) -> str:
    """For intake and capture: the subject often names the customer or the deal."""
    subject, text = subject_text(mail), own_text(mail)
    return f"Subject: {subject}\n\n{text}".strip() if subject else text


def command(text: str) -> str | None:
    """"confirm" / "cancel" when that is the first word and nothing else is asked for: "Confirm, but make it 300k" is a
    change, so the draft is shown again instead of being saved as it was. A signature below doesn't matter."""
    first = re.split(r"\n\s*\n", text.strip(), maxsplit=1)[0]
    if cut := _SIGNATURE.search(first):
        first = first[:cut.start()]
    hit = _COMMAND.match(first)
    return hit.group(1).lower() if hit and _POLITE.fullmatch(hit.group(2)) else None


def number_choice(text: str) -> int | None:
    hit = re.match(r"^\W*(\d{1,2})\b", text.strip())
    return int(hit.group(1)) if hit else None
