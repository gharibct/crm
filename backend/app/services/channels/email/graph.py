"""Microsoft Graph for one mailbox: an app registration with Mail.ReadWrite and Mail.Send, which an Exchange application
access policy restricts to MAIL_MAILBOX. Only what the poller needs; replies go to one address, never to everyone."""

import base64
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import settings

LOGIN = "https://login.microsoftonline.com"
GRAPH = "https://graph.microsoft.com/v1.0"
_FIELDS = "id,internetMessageId,conversationId,subject,from,sender,receivedDateTime,body,hasAttachments,internetMessageHeaders"
# Plain text bodies; ids that stay valid when a message moves to another folder.
_PREFER = 'outlook.body-content-type="text", IdType="ImmutableId"'


class GraphError(Exception):
    """Graph or the sign-in refused, or can't be reached. Carries a status and a code, never a token or a body."""


@dataclass(frozen=True)
class Mail:
    id: str
    internet_message_id: str
    conversation_id: str
    subject: str
    sender: str  # From, lower case
    on_behalf: bool  # the Sender is someone else than From
    received_at: datetime
    body: str
    has_attachments: bool
    headers: list[tuple[str, str]] = field(default_factory=list)  # in order; names lower case

    def header(self, name: str) -> str | None:
        """The topmost one: the receiving server adds its own above whatever the message carried."""
        return next((v for k, v in self.headers if k == name), None)


@dataclass(frozen=True)
class Attachment:
    name: str
    content_type: str
    content: bytes
    content_id: str | None = None  # an inline image: <img src="cid:...">


def _address(value: dict[str, Any] | None) -> str:
    return str(((value or {}).get("emailAddress") or {}).get("address") or "").strip().lower()


def _mail(raw: dict[str, Any]) -> Mail:
    sender, from_ = _address(raw.get("sender")), _address(raw.get("from"))
    return Mail(
        id=raw["id"], internet_message_id=raw.get("internetMessageId") or raw["id"], conversation_id=raw.get("conversationId") or raw["id"],
        subject=raw.get("subject") or "", sender=from_, on_behalf=bool(sender) and sender != from_,
        received_at=datetime.fromisoformat(raw["receivedDateTime"].replace("Z", "+00:00")),
        body=(raw.get("body") or {}).get("content") or "", has_attachments=bool(raw.get("hasAttachments")),
        headers=[(str(h.get("name", "")).lower(), str(h.get("value", ""))) for h in raw.get("internetMessageHeaders") or []])


class GraphClient:
    """`async with GraphClient() as graph`. `transport`: tests pass an httpx.MockTransport."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._http = httpx.AsyncClient(timeout=30, transport=transport)
        self._token: tuple[str, float] | None = None
        self._folders: dict[str, str] = {}
        self._box = f"{GRAPH}/users/{quote(settings.mail_mailbox)}"

    async def __aenter__(self) -> "GraphClient":
        return self

    async def __aexit__(self, *_: object) -> None:
        await self._http.aclose()

    async def _bearer(self) -> str:
        if self._token is None or self._token[1] <= time.monotonic():
            try:
                resp = await self._http.post(f"{LOGIN}/{quote(settings.mail_tenant_id)}/oauth2/v2.0/token", data={
                    "grant_type": "client_credentials", "client_id": settings.mail_client_id,
                    "client_secret": settings.mail_client_secret, "scope": "https://graph.microsoft.com/.default"})
            except httpx.HTTPError as exc:
                raise GraphError(f"sign-in: {type(exc).__name__}") from exc
            if resp.status_code != 200:
                raise GraphError(f"sign-in refused ({resp.status_code})")
            body = resp.json()
            self._token = (body["access_token"], time.monotonic() + int(body.get("expires_in", 3600)) - 300)
        return self._token[0]

    async def _call(self, method: str, path: str, *, params: dict[str, str] | None = None, json: Any = None) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {await self._bearer()}", "Prefer": _PREFER}
        try:
            resp = await self._http.request(method, f"{self._box}{path}", params=params, json=json, headers=headers)
        except httpx.HTTPError as exc:
            raise GraphError(f"{method}: {type(exc).__name__}") from exc
        if resp.status_code >= 400:
            try:
                code = resp.json()["error"]["code"]
            except (ValueError, KeyError, TypeError):
                code = "error"
            raise GraphError(f"{method} {resp.status_code} {code}")
        return resp.json() if resp.content else {}

    # --- reading ------------------------------------------------------------------------------------------------------
    async def unread(self, limit: int = 20) -> list[Mail]:
        """Oldest first. Graph wants the sort column in the filter too."""
        data = await self._call("GET", "/mailFolders/inbox/messages", params={
            "$filter": "receivedDateTime ge 2000-01-01T00:00:00Z and isRead eq false", "$orderby": "receivedDateTime asc",
            "$top": str(limit), "$select": _FIELDS})
        return [_mail(m) for m in data.get("value", [])]

    async def find(self, internet_message_id: str) -> str | None:
        """The current id of a message we handled earlier (any folder)."""
        data = await self._call("GET", "/messages", params={
            "$filter": f"internetMessageId eq '{internet_message_id.replace(chr(39), chr(39) * 2)}'", "$top": "1", "$select": "id"})
        return next((m["id"] for m in data.get("value", [])), None)

    async def file_away(self, message_id: str, folder: str) -> None:
        """Marks it read, then moves it: read first, so a failed move never has it handled again."""
        await self._call("PATCH", f"/messages/{quote(message_id)}", json={"isRead": True})
        await self._call("POST", f"/messages/{quote(message_id)}/move", json={"destinationId": await self._folder(folder)})

    async def _folder(self, name: str) -> str:
        if name not in self._folders:
            found = (await self._call("GET", "/mailFolders", params={"$filter": f"displayName eq '{name}'"})).get("value", [])
            made = found[0] if found else await self._call("POST", "/mailFolders", json={"displayName": name})
            self._folders[name] = made["id"]
        return self._folders[name]

    # --- sending ------------------------------------------------------------------------------------------------------
    async def reply(self, message_id: str, to: str, html: str, attachments: list[Attachment] | None = None) -> None:
        """In the same thread, to `to` only. Not Graph's /reply action: that one answers the message's Reply-To, which
        the writer of an email chooses."""
        draft = await self._call("POST", f"/messages/{quote(message_id)}/createReply")
        await self._send(draft["id"], to, {}, html, attachments)

    async def send(self, to: str, subject: str, html: str, attachments: list[Attachment] | None = None) -> None:
        draft = await self._call("POST", "/messages", json={"subject": subject})
        await self._send(draft["id"], to, {"subject": subject}, html, attachments)

    async def _send(self, draft_id: str, to: str, extra: dict[str, Any], html: str, attachments: list[Attachment] | None) -> None:
        path = f"/messages/{quote(draft_id)}"
        await self._call("PATCH", path, json={
            **extra, "toRecipients": [{"emailAddress": {"address": to}}], "ccRecipients": [], "bccRecipients": [],
            "body": {"contentType": "HTML", "content": html}})
        for a in attachments or []:
            await self._call("POST", f"{path}/attachments", json={
                "@odata.type": "#microsoft.graph.fileAttachment", "name": a.name, "contentType": a.content_type,
                "contentBytes": base64.b64encode(a.content).decode(), **({"contentId": a.content_id, "isInline": True} if a.content_id else {})})
        await self._call("POST", f"{path}/send")
