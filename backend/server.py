import os
import io
import csv
import hmac
import html
import secrets
import uuid
import time
import json
import logging
import httpx
import asyncio
from pathlib import Path
from datetime import datetime, timezone, date, timedelta
from typing import List, Optional, Literal, Annotated, Dict
from urllib.parse import urlencode, urlsplit

from fastapi import FastAPI, APIRouter, HTTPException, Query, Header, Body, Request, Depends
from fastapi.responses import StreamingResponse, RedirectResponse, HTMLResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, BeforeValidator, ConfigDict, model_validator

import tax as taxlib
import receipt_dupes
from pgdb import Database

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# Supabase Postgres (replaces MongoDB/Motor). See pgdb.py for the Motor-compatible
# adapter and supabase/migrations/0001_init.sql for the schema.
db = Database(os.environ.get("SUPABASE_DB_URL", ""))

ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY")
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-6")
ANTHROPIC_VISION_MODEL = os.environ.get("ANTHROPIC_VISION_MODEL", ANTHROPIC_MODEL)
_anthropic_client = None


def anthropic_client():
    global _anthropic_client
    if _anthropic_client is None:
        if not ANTHROPIC_API_KEY:
            raise HTTPException(503, "AI is not configured on the server (ANTHROPIC_API_KEY missing)")
        from anthropic import AsyncAnthropic
        _anthropic_client = AsyncAnthropic(api_key=ANTHROPIC_API_KEY)
    return _anthropic_client


def _claude_text(resp) -> str:
    return "".join(getattr(b, "text", "") for b in resp.content if getattr(b, "type", "") == "text")

app = FastAPI(title="GigTax API")
api_router = APIRouter(prefix="/api")


@app.get("/health")
async def health():
    # Liveness/readiness probe for the K8s deployment. Kept dependency-free so a
    # slow/unavailable DB never trips the health check.
    return {"status": "ok"}


# Marketing landing page (served here so it's reachable via the /api ingress).
_SITE_HTML_PATH = Path(__file__).resolve().parent.parent / "website" / "index.html"


@api_router.get("/site")
async def marketing_site():
    try:
        html = _SITE_HTML_PATH.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise HTTPException(404, "Site not found")
    return HTMLResponse(html)


@api_router.get("/privacy")
async def privacy_page():
    try:
        return HTMLResponse((_SITE_HTML_PATH.parent / "privacy.html").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise HTTPException(404, "Not found")


@api_router.get("/terms")
async def terms_page():
    try:
        return HTMLResponse((_SITE_HTML_PATH.parent / "terms.html").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise HTTPException(404, "Not found")


class WaitlistEntry(BaseModel):
    email: str


@api_router.post("/waitlist")
async def join_waitlist(entry: WaitlistEntry):
    email = (entry.email or "").strip().lower()
    if "@" not in email or "." not in email:
        raise HTTPException(400, "Invalid email")
    await db.waitlist.update_one(
        {"email": email},
        {"$setOnInsert": {"email": email, "created_at": now_iso()}},
        upsert=True,
    )
    return {"ok": True}

logging.basicConfig(level=logging.INFO,
                    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger("gigtax")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Authentication — own Google OAuth + Sign in with Apple, sessions in Postgres
# ---------------------------------------------------------------------------


def _as_dt(v):
    if isinstance(v, str):
        try:
            v = datetime.fromisoformat(v)
        except ValueError:
            return None
    return v


async def current_user(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")
    token = authorization.split(" ", 1)[1].strip()
    sess = await db.user_sessions.find_one({"session_token": token}, {"_id": 0})
    if not sess:
        raise HTTPException(status_code=401, detail="Invalid session")
    exp = _as_dt(sess.get("expires_at"))
    if isinstance(exp, datetime):
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp < datetime.now(timezone.utc):
            raise HTTPException(status_code=401, detail="Session expired")
    user = await db.users.find_one({"user_id": sess["user_id"]}, {"_id": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


class Owner:
    """The authenticated caller. `profile_id` is the ONLY profile they may read
    or write. Profiles are keyed by the account's user_id (sign-in sets the
    app's profile id to user_id, and /auth/claim re-keys any pre-login device
    data onto it), so an account owns exactly one profile_id == user_id."""
    __slots__ = ("user", "profile_id", "token")

    def __init__(self, user: dict, token: str):
        self.user = user
        self.profile_id = user["user_id"]
        self.token = token


def _bearer(authorization: Optional[str]) -> Optional[str]:
    if authorization and authorization.startswith("Bearer "):
        return authorization.split(" ", 1)[1].strip() or None
    return None


def _check_pid(owner: "Owner", supplied: Optional[str]):
    # Legacy clients still send profile_id. Accept it only when it is the
    # caller's own; anything else is an attempt to reach someone else's data.
    if supplied not in (None, "", owner.profile_id):
        raise HTTPException(status_code=403, detail="Not your profile")


async def require_owner(request: Request, authorization: Optional[str] = Header(None)) -> Owner:
    """FastAPI dependency for every data route: valid, unexpired Bearer session
    -> Owner. Rejects a query-string profile_id that isn't the caller's (403)."""
    user = await current_user(authorization)
    owner = Owner(user, _bearer(authorization))
    _check_pid(owner, request.query_params.get("profile_id"))
    return owner


DOWNLOAD_TICKET_TTL = timedelta(minutes=5)


async def require_owner_or_ticket(request: Request, authorization: Optional[str] = Header(None),
                                  ticket: Optional[str] = Query(None)) -> Owner:
    """For URLs the app opens in a browser / OS handler (CSV/XLSX exports,
    Drive-connect), which cannot carry an Authorization header. The app first
    calls POST /api/auth/ticket (Bearer) and appends ?ticket=..., a random,
    single-use token valid for 5 minutes, instead of the long-lived session."""
    if _bearer(authorization):
        return await require_owner(request, authorization)
    if not ticket:
        raise HTTPException(status_code=401, detail="Not authenticated")
    doc = await db.oauth_states.find_one({"state": f"tkt_{ticket}"})
    if not doc or doc.get("kind") != "ticket":
        raise HTTPException(status_code=401, detail="Invalid ticket")
    await db.oauth_states.delete_one({"state": f"tkt_{ticket}"})  # single use
    created = _as_dt(doc.get("created_at"))
    if isinstance(created, datetime) and created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    if not isinstance(created, datetime) or created + DOWNLOAD_TICKET_TTL < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Ticket expired")
    user = await db.users.find_one({"user_id": doc.get("user_id")}, {"_id": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    owner = Owner(user, None)
    _check_pid(owner, request.query_params.get("profile_id"))
    return owner


def _own_payload(payload: dict, owner: Owner) -> dict:
    """Body-carried profile_id: must be absent or the caller's; force it."""
    payload = dict(payload or {})
    _check_pid(owner, payload.get("profile_id"))
    payload["profile_id"] = owner.profile_id
    return payload


# ---------------------------------------------------------------------------
# 14-day free trial + subscription enforcement (see subscription.py)
# ---------------------------------------------------------------------------
import hashlib  # noqa: E402
import subscription as subs  # noqa: E402

subscription_router, require_entitled, ensure_trial, subscription_status = subs.build(db, require_owner)


def _trial_keys(email: Optional[str], apple_sub: Optional[str] = None) -> list:
    keys = []
    if email and not email.endswith("@appleid.private"):
        keys.append("e:" + hashlib.sha256(email.strip().lower().encode()).hexdigest())
    if apple_sub:
        keys.append("a:" + hashlib.sha256(apple_sub.encode()).hexdigest())
    return keys


async def _signup_trial(email: Optional[str], apple_sub: Optional[str] = None) -> dict:
    """Trial fields for a NEW account. One trial per identity: an unsalted
    sha256 of the email / Apple sub is kept in trial_claims (survives account
    deletion), so delete-and-re-sign-up resumes the original trial clock."""
    fields = subs.new_user_fields()
    keys = _trial_keys(email, apple_sub)
    for k in keys:
        prior = await db.trial_claims.find_one({"key": k})
        if prior:
            start = subs._dt(prior["trial_started_at"])
            fields = {"trial_started_at": start.isoformat(),
                      "trial_ends_at": (start + timedelta(days=subs.trial_days())).isoformat(),
                      "sub_status": "trial"}
            break
    for k in keys:
        await db.trial_claims.update_one({"key": k}, {"$setOnInsert": {
            "key": k, "trial_started_at": fields["trial_started_at"]}}, upsert=True)
    return fields


@api_router.get("/auth/me")
async def auth_me(authorization: Optional[str] = Header(None)):
    user = await current_user(authorization)
    return {"user": user}


@api_router.post("/auth/logout")
async def auth_logout(authorization: Optional[str] = Header(None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1].strip()
        await db.user_sessions.delete_one({"session_token": token})
    return {"ok": True}


@api_router.post("/auth/ticket")
async def auth_ticket(owner: Owner = Depends(require_owner)):
    """Mint a short-lived single-use ticket for a browser-opened URL."""
    t = uuid.uuid4().hex + uuid.uuid4().hex
    await db.oauth_states.delete_many(
        {"created_at": {"$lt": datetime.now(timezone.utc) - timedelta(minutes=10)}})
    await db.oauth_states.insert_one({"state": f"tkt_{t}", "kind": "ticket",
                                      "user_id": owner.profile_id,
                                      "created_at": datetime.now(timezone.utc)})
    return {"ticket": t, "expires_in": int(DOWNLOAD_TICKET_TTL.total_seconds())}


_DATA_COLLS = ("profiles", "vehicles", "trips", "income", "expenses", "shifts", "ue_jobs", "drive_tokens")


@api_router.post("/auth/claim")
async def auth_claim(payload: dict = Body(...), owner: Owner = Depends(require_owner)):
    """Move a device's local (anonymous, pre-login) data onto the signed-in
    account, once, only if that account has no data yet. The source must be an
    anonymous device id: ids that belong to any account (user_*/demo_*) can
    never be claimed, so this can't be used to pull another user's data."""
    src = (payload or {}).get("from_profile_id")
    uid = owner.profile_id
    if owner.user.get("is_demo") or not src or src == uid:
        return {"claimed": False}
    if await db.users.find_one({"user_id": src}) or str(src).startswith(("user_", "demo_")):
        raise HTTPException(status_code=403, detail="Not an anonymous device profile")
    for name in _DATA_COLLS:
        if await db[name].find_one({"profile_id": uid}):
            return {"claimed": False}
    moved = 0
    for name in _DATA_COLLS:
        res = await db[name].update_many({"profile_id": src}, {"$set": {"profile_id": uid}})
        moved += res.modified_count
    return {"claimed": moved > 0, "moved": moved}


async def _revoke_google(token_enc: Optional[str]):
    if not token_enc or not _fernet:
        return
    try:
        async with httpx.AsyncClient(timeout=10) as hc:
            await hc.post("https://oauth2.googleapis.com/revoke", data={"token": _dec(token_enc)})
    except Exception as e:  # best effort; the row is deleted regardless
        logger.warning("drive token revoke failed: %s", e)


@api_router.delete("/account")
async def delete_account(owner: Owner = Depends(require_owner)):
    """Permanently delete the signed-in driver's account and ALL their data.
    Required by the Apple App Store & Google Play for apps with sign-in."""
    uid = owner.profile_id
    row = await db.drive_tokens.find_one({"profile_id": uid})
    if row:
        await _revoke_google(row.get("refresh_token") or row.get("access_token"))
    deleted: dict = {}
    for name in _DATA_COLLS:
        res = await db[name].delete_many({"profile_id": uid})
        deleted[name] = res.deleted_count
    deleted["oauth_states"] = (await db.oauth_states.delete_many({"user_id": uid})).deleted_count \
        + (await db.oauth_states.delete_many({"profile_id": uid})).deleted_count
    deleted["user_sessions"] = (await db.user_sessions.delete_many({"user_id": uid})).deleted_count
    deleted["user"] = (await db.users.delete_one({"user_id": uid})).deleted_count
    return {"ok": True, "deleted": deleted}


# ---------------------------------------------------------------------------
# Own-branded Google OAuth (driversgigtax.app) — backend-mediated code flow.
# ---------------------------------------------------------------------------
def _google_client_id() -> str:
    return os.environ.get("GOOGLE_CLIENT_ID", "")


def _google_client_secret() -> str:
    return os.environ.get("GOOGLE_CLIENT_SECRET", "")


GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo"


def _public_base(request: Request) -> str:
    proto = request.headers.get("x-forwarded-proto", "https")
    host = request.headers.get("x-forwarded-host") or request.headers.get("host")
    return f"{proto}://{host}"


async def _login_google_user(email: str, name, picture) -> str:
    existing = await db.users.find_one({"email": email}, {"_id": 0})
    if existing:
        user_id = existing["user_id"]
        await db.users.update_one({"user_id": user_id}, {"$set": {"name": name, "picture": picture}})
    else:
        user_id = f"user_{uuid.uuid4().hex[:12]}"
        await db.users.insert_one({
            "user_id": user_id, "email": email, "name": name,
            "picture": picture, "created_at": now_iso(),
            **(await _signup_trial(email)),
        })
    return await _new_session(user_id)


async def _new_session(user_id: str) -> str:
    session_token = uuid.uuid4().hex
    # replaces the Mongo TTL index on user_sessions.expires_at
    await db.user_sessions.delete_many({"expires_at": {"$lt": datetime.now(timezone.utc)}})
    await db.user_sessions.insert_one({
        "session_token": session_token, "user_id": user_id,
        "created_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=7),
    })
    return session_token


# ---------------------------------------------------------------- Sign in with Apple (iOS)
APPLE_AUDIENCES = [a.strip() for a in os.environ.get("APPLE_AUDIENCES", "").split(",") if a.strip()]
_apple_jwks = None


@api_router.post("/auth/apple")
async def auth_apple(payload: dict = Body(...)):
    """Verify an Apple identityToken (RS256 vs Apple JWKS, issuer + audience +
    expiry) and issue the same session token the Google flow uses. Users are
    keyed by Apple `sub`; if Apple shares an email that already has an account
    (e.g. from Google sign-in) the Apple ID is linked to that account so the
    driver sees the same data."""
    global _apple_jwks
    import jwt as pyjwt
    token = (payload or {}).get("identity_token")
    if not token:
        raise HTTPException(400, "identity_token required")
    if not APPLE_AUDIENCES:
        raise HTTPException(500, "Apple sign-in not configured")
    try:
        if _apple_jwks is None:
            _apple_jwks = pyjwt.PyJWKClient("https://appleid.apple.com/auth/keys")
        key = await asyncio.to_thread(lambda: _apple_jwks.get_signing_key_from_jwt(token).key)
        claims = pyjwt.decode(token, key, algorithms=["RS256"], audience=APPLE_AUDIENCES,
                              issuer="https://appleid.apple.com")
    except Exception as e:
        logger.warning("apple token rejected: %s", e)
        raise HTTPException(401, "Invalid Apple sign-in")
    sub = claims["sub"]
    # Only trust Apple's own verified email — never an email sent by the client
    # (that would let anyone link their Apple ID to someone else's account).
    verified = str(claims.get("email_verified", "")).lower() == "true"
    email = claims.get("email") if verified else None
    name = (payload.get("full_name") or "").strip() or None
    user = await db.users.find_one({"apple_sub": sub}, {"_id": 0})
    if not user and email:
        user = await db.users.find_one({"email": email}, {"_id": 0})
        if user:
            await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"apple_sub": sub}})
    if user:
        user_id = user["user_id"]
        if name and not user.get("name"):
            await db.users.update_one({"user_id": user_id}, {"$set": {"name": name}})
    else:
        user_id = f"user_{uuid.uuid4().hex[:12]}"
        await db.users.insert_one({"user_id": user_id, "apple_sub": sub, "email": email or f"{sub}@appleid.private",
                                   "name": name, "picture": None, "created_at": now_iso(),
                                   **(await _signup_trial(email, sub))})
    return {"session_token": await _new_session(user_id), "user_id": user_id}


def _const_eq(got: str, expected: str) -> bool:
    got = got or ""
    expected = expected or ""
    if not got or not expected or len(got) != len(expected):
        return False
    return hmac.compare_digest(got, expected)


def _oauth_redirect_origins() -> set:
    return {item.strip().rstrip("/") for item in os.environ.get("OAUTH_REDIRECT_ORIGINS", "").split(",") if item.strip()}


def redirect_allowed(url: str) -> bool:
    """driversgigtax:// or an https origin listed in OAUTH_REDIRECT_ORIGINS."""
    if not url or any(c in url for c in ("\r", "\n", "\x00", "\\")):
        return False
    parts = urlsplit(url)
    if parts.username or parts.password:
        return False
    scheme = (parts.scheme or "").lower()
    if scheme == "driversgigtax":
        return True
    if scheme != "https" or not parts.hostname:
        return False
    if parts.port not in (None, 443):
        origin = f"https://{parts.hostname}:{parts.port}"
    else:
        origin = f"https://{parts.hostname}"
    return origin in _oauth_redirect_origins()


_rate_buckets: Dict[str, list] = {}


def reset_rate_limits() -> None:
    _rate_buckets.clear()


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip() or "unknown"
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _rate_limit(key: str, limit_env: str, default_limit: int, window_s: int = 60) -> None:
    try:
        limit = int(os.environ.get(limit_env, str(default_limit)))
    except ValueError:
        limit = default_limit
    if limit <= 0:
        return
    now = time.monotonic()
    hits = [t for t in _rate_buckets.get(key, []) if now - t < window_s]
    if len(hits) >= limit:
        raise HTTPException(status_code=429, detail="Too many requests")
    hits.append(now)
    _rate_buckets[key] = hits


def _reject_demo_premium(owner: "Owner") -> None:
    if owner.user.get("is_demo"):
        raise HTTPException(status_code=403, detail="Demo accounts can't use this feature")


@api_router.post("/auth/demo")
async def auth_demo(request: Request, x_demo_review_secret: Optional[str] = Header(None)):
    """Reviewer demo. Off unless DEMO_ENABLED=true and the request carries
    X-Demo-Review-Secret matching DEMO_REVIEW_SECRET. Demo accounts are not
    entitled to Ask or receipt scan."""
    _rate_limit(f"demo:{_client_ip(request)}", "DEMO_RATE_LIMIT", 5)
    if not subs._env_bool("DEMO_ENABLED", False):
        raise HTTPException(status_code=404, detail="Not found")
    if not _const_eq(x_demo_review_secret or "", os.environ.get("DEMO_REVIEW_SECRET") or ""):
        raise HTTPException(status_code=401, detail="Demo access denied")
    from datetime import date as _date
    cutoff = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    stale = [u["user_id"] async for u in db.users.find({"is_demo": True, "created_at": {"$lt": cutoff}}, {"user_id": 1})]
    if stale:
        for coll in ("profiles", "income", "expenses", "trips", "shifts", "vehicles", "drive_tokens", "ue_jobs"):
            await db[coll].delete_many({"profile_id": {"$in": stale}})
        await db.user_sessions.delete_many({"user_id": {"$in": stale}})
        await db.users.delete_many({"user_id": {"$in": stale}})

    uid = f"demo_{uuid.uuid4().hex[:12]}"
    await db.users.insert_one({"user_id": uid, "email": f"{uid}@demo.driversgigtax.app", "name": "Demo Driver",
                               "picture": None, "is_demo": True, "created_at": now_iso(),
                               **subs.new_user_fields()})
    today = _date.today()
    d = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731
    veh = Vehicle(profile_id=uid, name="Demo car", registration="DEMO01", make_model="Toyota Camry Hybrid",
                  year=2022, fuel_type="hybrid", ownership="own", business_use_start=d(60),
                  opening_odometer=42000, opening_odometer_date=d(60), is_active=True)
    await db.vehicles.insert_one(veh.model_dump())
    await db.profiles.insert_one(Profile(
        profile_id=uid, country="AU", region="NSW", driver_name="Demo Driver", work_type="both",
        platforms=["Uber", "DiDi", "Uber Eats"], legal_name="Demo Driver", tax_id_on_file=True,
        registration_status="registered", reporting_frequency="quarterly", theme="light", onboarded=True,
    ).model_dump())
    incomes, expenses, trips, shifts = [], [], [], []
    plats = ["Uber", "DiDi", "Uber Eats"]
    for n in range(0, 42):
        if n % 7 in (2,):  # one day off a week
            continue
        p = plats[n % 3]
        amt = round(140 + (n * 37) % 120 + (0.45 if n % 2 else 0.8), 2)
        incomes.append(Income(profile_id=uid, date=d(n), amount=amt, platform=p).model_dump())
        km = round(95 + (n * 13) % 80 + 0.4, 1)
        start = datetime.combine(today - timedelta(days=n), datetime.min.time(), tzinfo=timezone.utc) + timedelta(hours=22)
        trips.append(Trip(profile_id=uid, date=d(n), distance_km=km, type="business", vehicle_id=veh.id, source="gps",
                          start_time=start.isoformat(), end_time=(start + timedelta(hours=7)).isoformat()).model_dump())
        shifts.append(Shift(profile_id=uid, date=d(n), hours=8, active_hours=6, platform=p, vehicle_id=veh.id).model_dump())
        if n % 3 == 0:
            expenses.append(Expense(profile_id=uid, date=d(n), amount=round(62 + n % 20 + 0.35, 2), category="fuel",
                                    merchant="Ampol", vehicle_id=veh.id, liters=34.2, gst=6.2).model_dump())
        if n % 10 == 0:
            trips.append(Trip(profile_id=uid, date=d(n), distance_km=18.0, type="personal", vehicle_id=veh.id).model_dump())
    expenses += [
        Expense(profile_id=uid, date=d(5), amount=49.0, category="phone", merchant="Telstra", gst=4.45).model_dump(),
        Expense(profile_id=uid, date=d(12), amount=32.5, category="tolls", merchant="Linkt", gst=2.95).model_dump(),
        Expense(profile_id=uid, date=d(20), amount=289.0, category="vehicle", merchant="Toyota Service", vehicle_id=veh.id, gst=26.27).model_dump(),
    ]
    await db.income.insert_many(incomes)
    await db.expenses.insert_many(expenses)
    await db.trips.insert_many(trips)
    await db.shifts.insert_many(shifts)
    token = uuid.uuid4().hex
    await db.user_sessions.insert_one({"session_token": token, "user_id": uid, "is_demo": True,
                                       "created_at": datetime.now(timezone.utc),
                                       "expires_at": datetime.now(timezone.utc) + timedelta(hours=24)})
    return {"session_token": token, "user_id": uid}


class GoogleStartIn(BaseModel):
    app_redirect: str
    backup: int = 0
    ticket: Optional[str] = None


class GooglePollIn(BaseModel):
    state: str
    poll_secret: str = ""


@api_router.post("/auth/google/start")
async def google_start(request: Request, body: GoogleStartIn):
    """Begin Google OAuth. Returns JSON only: the Google URL (which carries the
    server-generated state) and a poll secret that is never placed on a URL.
    app_redirect must be driversgigtax:// or an https origin in
    OAUTH_REDIRECT_ORIGINS. Anything else is 400 and is not stored."""
    if not redirect_allowed(body.app_redirect):
        raise HTTPException(status_code=400, detail="Invalid redirect")
    if body.backup:
        owner = await require_owner_or_ticket(request, request.headers.get("authorization"), body.ticket)
        profile_id = owner.profile_id
    else:
        profile_id = None
    if not _google_client_id():
        raise HTTPException(status_code=500, detail="Google login not configured")
    state = secrets.token_urlsafe(32)
    poll_secret = secrets.token_urlsafe(32)
    await db.oauth_states.delete_many(
        {"created_at": {"$lt": datetime.now(timezone.utc) - timedelta(minutes=10)}})
    await db.oauth_states.insert_one({
        "state": state, "app_redirect": body.app_redirect, "poll_secret": poll_secret,
        "backup": bool(body.backup), "profile_id": profile_id,
        "created_at": datetime.now(timezone.utc),
    })
    redirect_uri = f"{_public_base(request)}/api/auth/google/callback"
    params = {
        "client_id": _google_client_id(),
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "prompt": "select_account",
    }
    if body.backup:
        params["scope"] = "openid email profile https://www.googleapis.com/auth/drive.file"
        params["access_type"] = "offline"
        params["include_granted_scopes"] = "true"
        params["prompt"] = "consent"
    return {"auth_url": f"{GOOGLE_AUTH_URL}?{urlencode(params)}", "state": state, "poll_secret": poll_secret}


@api_router.get("/auth/google/callback")
async def google_callback(request: Request, code: Optional[str] = Query(None),
                          state: Optional[str] = Query(None), error: Optional[str] = Query(None)):
    st = await db.oauth_states.find_one({"state": state}) if state else None
    app_redirect = (st or {}).get("app_redirect") or ""

    def _must_allow():
        # Re-check at the bounce so a stored value can never become an open redirect.
        if not redirect_allowed(app_redirect):
            raise HTTPException(status_code=400, detail="Invalid redirect")

    async def finish(fragment: str, *, keep: bool = False, session_token: str = None):
        _must_allow()
        if state:
            if keep and session_token:
                await db.oauth_states.update_one(
                    {"state": state},
                    {"$set": {"session_token": session_token, "ready_at": datetime.now(timezone.utc)}},
                )
            else:
                await db.oauth_states.delete_one({"state": state})
        return bounce(fragment)

    def bounce(fragment: str):
        _must_allow()
        # The session token is never put on this URL. The app polls with the
        # secret it received in the JSON start response.
        if app_redirect.startswith("https://"):
            return RedirectResponse(f"{app_redirect}#{fragment}")
        sep = "&" if "?" in app_redirect else "?"
        target = f"{app_redirect}{sep}{fragment}"
        safe = html.escape(target, quote=True)
        script_url = json.dumps(target).replace("<", "\\u003c").replace(">", "\\u003e")
        page = f"""<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url={safe}">
<script>window.location.replace({script_url});setTimeout(function(){{window.location.href={script_url};}},400);</script>
<style>body{{font-family:-apple-system,Roboto,Helvetica,sans-serif;background:#0A1420;color:#fff;
display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;text-align:center;padding:24px}}
a{{color:#0A1420;background:#4FC3F7;font-size:17px;font-weight:600;text-decoration:none;padding:14px 28px;
border-radius:12px;margin-top:24px;display:inline-block}}p{{opacity:.7;font-size:15px}}</style>
</head><body><div><p>Signing you in…</p>
<a href="{safe}">Return to Drivers Gig Tax</a></div></body></html>"""
        return HTMLResponse(page)

    if error or not code or not st:
        return await finish("auth_error=1")
    redirect_uri = f"{_public_base(request)}/api/auth/google/callback"
    async with httpx.AsyncClient(timeout=15) as hc:
        tok = await hc.post(GOOGLE_TOKEN_URL, data={
            "code": code, "client_id": _google_client_id(),
            "client_secret": _google_client_secret(), "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        })
        if tok.status_code != 200:
            return await finish("auth_error=token")
        tokjson = tok.json()
        access_token = tokjson.get("access_token")
        ui = await hc.get(GOOGLE_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
        if ui.status_code != 200:
            return await finish("auth_error=userinfo")
        info = ui.json()
    email = info.get("email")
    if not email:
        return await finish("auth_error=noemail")

    if st.get("backup") and st.get("profile_id"):
        await _save_drive_tokens(st["profile_id"], tokjson, email)
        return await finish("drive_connected=1")

    session_token = await _login_google_user(email, info.get("name"), info.get("picture"))
    return await finish("signed_in=1", keep=True, session_token=session_token)


@api_router.post("/auth/google/poll")
async def google_poll(body: GooglePollIn):
    """Return the session token only to the caller that holds the poll secret
    from POST /auth/google/start. The secret is not accepted on the query string."""
    doc = await db.oauth_states.find_one({"state": body.state})
    expected = (doc or {}).get("poll_secret") or ""
    if not doc or not _const_eq(body.poll_secret or "", expected):
        raise HTTPException(status_code=401, detail="Invalid poll")
    token = doc.get("session_token")
    if not token:
        return {"status": "pending"}
    await db.oauth_states.delete_one({"state": body.state})
    return {"status": "ready", "session_token": token}




PyObjectId = Annotated[str, BeforeValidator(str)]


# ---------------------------------------------------------------------------
# Google Drive backup (per-profile, user's own Drive)
# ---------------------------------------------------------------------------
from cryptography.fernet import Fernet as _Fernet
_DRIVE_KEY = os.environ.get("DRIVE_ENCRYPTION_KEY", "")
_fernet = _Fernet(_DRIVE_KEY.encode()) if _DRIVE_KEY else None
DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
DRIVE_API_URL = "https://www.googleapis.com/drive/v3/files"


def _enc(v: str) -> str: return _fernet.encrypt(v.encode()).decode()
def _dec(v: str) -> str: return _fernet.decrypt(v.encode()).decode()


async def _save_drive_tokens(profile_id: str, tokjson: dict, email: str):
    if not _fernet:
        logger.error("Drive connect: DRIVE_ENCRYPTION_KEY is not set — tokens not saved")
        return
    upd = {
        "profile_id": profile_id, "email": email,
        "access_token": _enc(tokjson.get("access_token", "")),
        "access_expires_at": time.time() + int(tokjson.get("expires_in", 3600)),
        "scopes": (tokjson.get("scope") or "").split(),
        "needs_reauth": False, "updated_at": now_iso(),
    }
    # Google only returns refresh_token on first consent — never overwrite with null.
    if tokjson.get("refresh_token"):
        upd["refresh_token"] = _enc(tokjson["refresh_token"])
    await db.drive_tokens.update_one({"profile_id": profile_id}, {"$set": upd}, upsert=True)


async def _drive_access_token(profile_id: str) -> str:
    row = await db.drive_tokens.find_one({"profile_id": profile_id})
    if not row or not row.get("refresh_token"):
        raise HTTPException(409, "Google Drive not connected")
    if row.get("access_expires_at", 0) > time.time() + 60:
        return _dec(row["access_token"])
    async with httpx.AsyncClient(timeout=20) as hc:
        r = await hc.post(GOOGLE_TOKEN_URL, data={
            "client_id": _google_client_id(), "client_secret": _google_client_secret(),
            "refresh_token": _dec(row["refresh_token"]), "grant_type": "refresh_token",
        })
    if r.status_code != 200:
        if r.status_code == 400 and r.json().get("error") == "invalid_grant":
            await db.drive_tokens.update_one({"profile_id": profile_id}, {"$set": {"needs_reauth": True}})
        raise HTTPException(502, "Google Drive access expired — tap Connect Google Drive again")
    new = r.json()
    await db.drive_tokens.update_one({"profile_id": profile_id}, {"$set": {
        "access_token": _enc(new["access_token"]),
        "access_expires_at": time.time() + int(new.get("expires_in", 3600)),
        "updated_at": now_iso(), "needs_reauth": False,
    }})
    return new["access_token"]


async def _drive_folder(token: str, name: str, parent: Optional[str] = None) -> str:
    parent_clause = f"'{parent}' in parents" if parent else "'root' in parents"
    q = (f"name = '{name}' and mimeType = 'application/vnd.google-apps.folder' "
         f"and {parent_clause} and trashed = false")
    async with httpx.AsyncClient(timeout=20) as hc:
        r = await hc.get(DRIVE_API_URL, params={"q": q, "spaces": "drive", "pageSize": 1, "fields": "files(id)"},
                         headers={"Authorization": f"Bearer {token}"})
        r.raise_for_status()
        files = r.json().get("files", [])
        if files:
            return files[0]["id"]
        meta = {"name": name, "mimeType": "application/vnd.google-apps.folder"}
        if parent:
            meta["parents"] = [parent]
        r2 = await hc.post(DRIVE_API_URL, params={"fields": "id"},
                           headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                           json=meta)
        r2.raise_for_status()
        return r2.json()["id"]


async def _drive_find(token: str, folder: str, name: str) -> Optional[str]:
    safe = name.replace("'", "\\'")
    q = f"name = '{safe}' and '{folder}' in parents and trashed = false"
    async with httpx.AsyncClient(timeout=20) as hc:
        r = await hc.get(DRIVE_API_URL, params={"q": q, "spaces": "drive", "pageSize": 1, "fields": "files(id)"},
                         headers={"Authorization": f"Bearer {token}"})
        r.raise_for_status()
        f = r.json().get("files", [])
        return f[0]["id"] if f else None


async def _drive_upload(token: str, content: bytes, filename: str, mime: str,
                        parent: str, file_id: Optional[str] = None) -> dict:
    boundary = "===" + uuid.uuid4().hex
    meta: dict = {"name": filename}
    if parent and not file_id:
        meta["parents"] = [parent]
    body = (f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
            + json.dumps(meta) + f"\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n").encode() \
        + content + f"\r\n--{boundary}--\r\n".encode()
    url = DRIVE_UPLOAD_URL if not file_id else f"{DRIVE_UPLOAD_URL}/{file_id}"
    method = "POST" if not file_id else "PATCH"
    async with httpx.AsyncClient(timeout=60) as hc:
        r = await hc.request(method, url, params={"uploadType": "multipart", "fields": "id,name"},
                             headers={"Authorization": f"Bearer {token}",
                                      "Content-Type": f'multipart/related; boundary="{boundary}"'},
                             content=body)
    r.raise_for_status()
    return r.json()


async def _drive_download(token: str, file_id: str) -> bytes:
    async with httpx.AsyncClient(timeout=60) as hc:
        r = await hc.get(f"{DRIVE_API_URL}/{file_id}", params={"alt": "media"},
                         headers={"Authorization": f"Bearer {token}"})
        r.raise_for_status()
        return r.content



def _decode_b64_image(s: str) -> bytes:
    import base64 as _b64
    if s[:5] == "data:" and "," in s[:64]:
        s = s.split(",", 1)[1]
    return _b64.b64decode(s)


def _build_backup_csv(income, expenses, trips) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Type", "Date", "Amount / Distance", "Category / Platform", "Merchant / Note", "Vehicle"])
    for i in income:
        w.writerow(["Income", i.get("date"), i.get("amount"), i.get("platform", ""), i.get("note", ""), i.get("vehicle_id", "")])
    for e in expenses:
        w.writerow(["Expense", e.get("date"), e.get("amount"), e.get("category", ""), e.get("merchant") or e.get("note", ""), e.get("vehicle_id", "")])
    for t in trips:
        w.writerow(["Trip", t.get("date"), t.get("distance_km"), t.get("type", ""), t.get("purpose", ""), t.get("vehicle_id", "")])
    return buf.getvalue().encode()


async def backup_profile(profile_id: str) -> dict:
    token = await _drive_access_token(profile_id)
    root = await _drive_folder(token, "GigTax Backups")
    income = [clean(x) for x in await db.income.find({"profile_id": profile_id}).to_list(10000)]
    expenses = [clean(x) for x in await db.expenses.find({"profile_id": profile_id}).to_list(10000)]
    trips = [clean(x) for x in await db.trips.find({"profile_id": profile_id}).to_list(10000)]
    vehicles = [clean(x) for x in await db.vehicles.find({"profile_id": profile_id}).to_list(10000)]
    shifts = [clean(x) for x in await db.shifts.find({"profile_id": profile_id}).to_list(10000)]
    ue_jobs = [clean(x) for x in await db.ue_jobs.find({"profile_id": profile_id}).to_list(20000)]
    # Full-fidelity JSON (source of truth for restore — keeps IDs, tax_treatment,
    # litres, gst, receipt images, etc. that the human-readable CSV drops).
    backup_json = json.dumps({
        "version": 2, "exported_at": now_iso(),
        "income": income, "expenses": expenses, "trips": trips, "vehicles": vehicles,
        "shifts": shifts, "ue_jobs": ue_jobs,
    }).encode()
    json_id = await _drive_find(token, root, "gigtax-data.json")
    await _drive_upload(token, backup_json, "gigtax-data.json", "application/json", root, json_id)
    # data CSV (overwrite in place)
    csv_bytes = _build_backup_csv(income, expenses, trips)
    csv_id = await _drive_find(token, root, "gigtax-data.csv")
    await _drive_upload(token, csv_bytes, "gigtax-data.csv", "text/csv", root, csv_id)
    # receipt images organised into month subfolders. Receipts already uploaded
    # are skipped (tracked per profile), so daily backups stay fast.
    row = await db.drive_tokens.find_one({"profile_id": profile_id}, {"uploaded_receipts": 1})
    done_ids = set((row or {}).get("uploaded_receipts") or [])
    todo = [e for e in expenses if e.get("receipt_image") and str(e.get("id")) not in done_ids]
    month_folders: dict = {}
    for e in todo:
        month = (e.get("date") or "")[:7] or "undated"
        if month not in month_folders:
            month_folders[month] = await _drive_folder(token, month, root)
    sem = asyncio.Semaphore(4)
    uploaded: list = []

    async def _one(e):
        try:
            data = _decode_b64_image(e["receipt_image"])
        except Exception:
            return
        month = (e.get("date") or "")[:7] or "undated"
        fname = f"receipt-{e.get('date', '')}-{str(e.get('id', ''))[:8]}.jpg"
        async with sem:
            fid = await _drive_find(token, month_folders[month], fname)
            await _drive_upload(token, data, fname, "image/jpeg", month_folders[month], fid)
        uploaded.append(str(e.get("id")))

    await asyncio.gather(*[_one(e) for e in todo])
    if uploaded:
        await db.drive_tokens.update_one({"profile_id": profile_id},
                                         {"$addToSet": {"uploaded_receipts": {"$each": uploaded}}})
    receipts = len(done_ids & {str(e.get("id")) for e in expenses}) + len(uploaded)
    ts = now_iso()
    await db.drive_tokens.update_one({"profile_id": profile_id},
                                     {"$set": {"last_backup_at": ts, "last_backup_count": receipts,
                                               "backup_state": "done", "last_error": None}})
    return {"backed_up_at": ts, "receipts": receipts,
            "records": len(income) + len(expenses) + len(trips)}


@api_router.get("/backups/status")
async def backup_status(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    row = await db.drive_tokens.find_one({"profile_id": profile_id})
    if not row:
        return {"connected": False}
    return {
        "connected": bool(row.get("refresh_token")) and not row.get("needs_reauth"),
        "needs_reauth": bool(row.get("needs_reauth")),
        "email": row.get("email"),
        "last_backup_at": row.get("last_backup_at"),
        "last_backup_count": row.get("last_backup_count"),
        "backup_state": row.get("backup_state") or "idle",   # idle | running | done | error
        "last_error": row.get("last_error"),
    }


def _backup_error_text(e: Exception) -> str:
    if isinstance(e, HTTPException):
        return str(e.detail)
    if isinstance(e, httpx.HTTPStatusError):
        try:
            msg = e.response.json().get("error", {}).get("message")
        except Exception:
            msg = None
        return f"Google Drive error {e.response.status_code}" + (f": {msg}" if msg else "")
    return "Backup failed — check your connection and try again"


async def _backup_job(profile_id: str):
    try:
        await backup_profile(profile_id)
    except Exception as e:  # recorded so the app can show the real reason
        logger.exception("drive backup failed for %s", profile_id)
        await db.drive_tokens.update_one({"profile_id": profile_id}, {"$set": {
            "backup_state": "error", "last_error": _backup_error_text(e), "backup_started_at": None}})


@api_router.post("/backups/google-drive")
async def run_backup(owner: Owner = Depends(require_owner)):
    """Starts the backup in the background and returns immediately (large
    receipt sets used to exceed the request timeout). Poll /backups/status."""
    profile_id = owner.profile_id
    if not _fernet:
        raise HTTPException(503, "Backups aren't configured on the server (DRIVE_ENCRYPTION_KEY missing)")
    row = await db.drive_tokens.find_one({"profile_id": profile_id})
    if not row or not row.get("refresh_token"):
        raise HTTPException(409, "Google Drive not connected")
    started = row.get("backup_started_at") or 0
    if row.get("backup_state") == "running" and time.time() - started < 600:
        return {"state": "running"}
    await db.drive_tokens.update_one({"profile_id": profile_id}, {"$set": {
        "backup_state": "running", "backup_started_at": time.time(), "last_error": None}})
    asyncio.create_task(_backup_job(profile_id))
    return {"state": "running"}


@api_router.post("/backups/disconnect")
async def disconnect_backup(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    await db.drive_tokens.delete_one({"profile_id": profile_id})
    return {"connected": False}


async def restore_profile(profile_id: str) -> dict:
    """Pull the full-fidelity JSON backup from Drive and merge it into this
    device's profile. Idempotent — records are upserted by their original id,
    so restoring twice never duplicates. profile_id is remapped to the current
    device so data shows up under the signed-in driver."""
    token = await _drive_access_token(profile_id)
    root = await _drive_folder(token, "GigTax Backups")
    fid = await _drive_find(token, root, "gigtax-data.json")
    if not fid:
        raise HTTPException(404, "No restorable backup found in Drive. Back up on your old device first.")
    raw = await _drive_download(token, fid)
    try:
        payload = json.loads(raw.decode())
    except Exception:
        raise HTTPException(422, "Backup file is unreadable")

    counts = {"income": 0, "expenses": 0, "trips": 0, "vehicles": 0, "shifts": 0, "ue_jobs": 0}

    async def _restore(coll, items, key):
        n = 0
        for it in items or []:
            if not isinstance(it, dict) or not it.get("id"):
                continue
            doc = dict(it)
            doc.pop("_id", None)
            doc["profile_id"] = profile_id  # attach to the current driver
            cur = await coll.find_one({"id": doc["id"]})
            if cur and cur.get("profile_id") != profile_id:
                continue  # id belongs to someone else — never overwrite it
            await coll.replace_one({"id": doc["id"], "profile_id": profile_id}, doc, upsert=True)
            n += 1
        counts[key] = n

    await _restore(db.vehicles, payload.get("vehicles"), "vehicles")
    await _restore(db.income, payload.get("income"), "income")
    await _restore(db.expenses, payload.get("expenses"), "expenses")
    await _restore(db.trips, payload.get("trips"), "trips")
    await _restore(db.shifts, payload.get("shifts"), "shifts")
    await _restore(db.ue_jobs, payload.get("ue_jobs"), "ue_jobs")
    return {"restored": counts, "exported_at": payload.get("exported_at"),
            "total": sum(counts.values())}


@api_router.post("/backups/restore")
async def run_restore(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    return await restore_profile(profile_id)


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
class RecurringPayment(BaseModel):
    amount: float
    frequency: Literal["weekly", "fortnightly", "monthly"] = "weekly"
    anchor_type: Literal["acquisition", "gigstart"] = "gigstart"
    anchor_date: str  # YYYY-MM-DD


class Vehicle(BaseModel):
    """Standalone vehicle document — each car keeps its own logbook & deduction."""
    model_config = ConfigDict(extra="allow")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    profile_id: str
    name: Optional[str] = None
    registration: Optional[str] = None
    make_model: Optional[str] = None
    year: Optional[int] = None
    purchase_price: Optional[float] = None
    fuel_type: Optional[Literal["petrol", "diesel", "hybrid", "electric", "lpg"]] = None
    business_use_start: Optional[str] = None
    ownership: Literal["own", "loan", "lease", "rental", "rent_to_buy"] = "own"
    recurring_payment: Optional[RecurringPayment] = None
    opening_odometer: Optional[float] = None
    opening_odometer_date: Optional[str] = None
    closing_odometer: Optional[float] = None
    closing_odometer_date: Optional[str] = None
    gps_calibration_pct: Optional[float] = 100.0  # scales GPS-tracked distance to match this car's odometer
    disposal_date: Optional[str] = None  # end of active period (sold/returned/replaced); None = still active
    is_active: bool = False
    created_at: str = Field(default_factory=now_iso)


class Profile(BaseModel):
    model_config = ConfigDict(extra="allow")
    profile_id: str
    country: str = "AU"
    region: Optional[str] = None
    driver_name: Optional[str] = None
    work_type: Literal["passengers", "delivery", "both"] = "delivery"
    platforms: List[str] = Field(default_factory=list)
    vehicle_ownership: Literal["own", "loan", "lease", "rental", "rent_to_buy"] = "own"
    acquisition_date: Optional[str] = None
    recurring_payment: Optional[RecurringPayment] = None
    vehicle: Optional[dict] = None  # legacy single-vehicle blob (migration source)
    # tax setup
    legal_name: Optional[str] = None
    accounting_method: Literal["cash", "accrual"] = "cash"
    tax_id_on_file: bool = False
    registration_status: Optional[Literal["registered", "not_registered", "unknown"]] = None
    registration_date: Optional[str] = None
    reporting_frequency: Optional[str] = None
    business_use_fallback: float = 100.0
    weekly_goal: Optional[float] = None
    week_start: int = 0  # 0=Mon … 6=Sun; first day of the driver's week
    tax_set_aside: Optional[float] = None
    vehicle_method: Optional[str] = None  # US/UK only
    vehicle_first_business_year: Optional[str] = None
    theme: Literal["dark", "light"] = "dark"
    onboarded: bool = False
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)


class Trip(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    profile_id: str
    date: str
    distance_km: float
    duration_min: Optional[float] = None
    type: Literal["business", "personal", "mixed"] = "business"
    business_pct: Optional[float] = None  # for mixed trips (0-100)
    purpose: Optional[str] = None         # collect/deliver/between_jobs/other_business/home/shopping/appointment/personal_other
    vehicle_id: Optional[str] = None
    from_label: Optional[str] = None
    to_label: Optional[str] = None
    odo_start: Optional[float] = None
    odo_end: Optional[float] = None
    note: Optional[str] = None
    start_time: Optional[str] = None  # ISO — drive start (GPS/auto drives)
    end_time: Optional[str] = None    # ISO — drive finish
    source: Literal["manual", "gps"] = "manual"
    created_at: str = Field(default_factory=now_iso)


class Income(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    profile_id: str
    date: str
    amount: float
    platform: Optional[str] = None
    tax_treatment: Literal["inclusive", "free", "exempt", "out_of_scope"] = "inclusive"
    note: Optional[str] = None
    created_at: str = Field(default_factory=now_iso)


class Expense(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    profile_id: str
    date: str
    amount: float
    category: Literal["fuel", "tolls", "vehicle", "phone", "other"] = "other"
    merchant: Optional[str] = None
    vehicle_id: Optional[str] = None
    tax_treatment: Literal["inclusive", "free", "exempt", "out_of_scope"] = "inclusive"
    note: Optional[str] = None
    liters: Optional[float] = None  # fuel volume (litres), for fuel receipts
    gst: Optional[float] = None  # GST amount as shown on the invoice; None = "no gst"
    txn_time: Optional[str] = None          # HH:MM on the receipt
    receipt_number: Optional[str] = None
    abn: Optional[str] = None
    card_last4: Optional[str] = None
    pump: Optional[str] = None
    # Filled by receipt_dupes.enrich_expense. Optional so older rows still load.
    image_sha256: Optional[str] = None
    image_dhash: Optional[str] = None
    image_dhash_rots: Optional[List[str]] = None
    image_ahash: Optional[str] = None
    image_ahash_rots: Optional[List[str]] = None
    client_dhash: Optional[str] = None
    client_dhash_rots: Optional[List[str]] = None
    client_ahash: Optional[str] = None
    client_ahash_rots: Optional[List[str]] = None
    amount_cents: Optional[int] = None
    norm_date: Optional[str] = None
    norm_time: Optional[str] = None
    norm_abn: Optional[str] = None
    norm_receipt_number: Optional[str] = None
    merchant_key: Optional[str] = None
    norm_card_last4: Optional[str] = None
    norm_litres: Optional[float] = None
    norm_pump: Optional[str] = None
    dupe_keep_with: Optional[List[str]] = None
    receipt_image: Optional[str] = None  # base64
    created_at: str = Field(default_factory=now_iso)


class Shift(BaseModel):
    """A manually logged online/working session — powers earnings-per-hour."""
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    profile_id: str
    date: str
    hours: float
    active_hours: Optional[float] = None            # time actually on a job (making money)
    active_by_platform: Optional[Dict[str, float]] = None  # active hrs split per app (multi-apping)
    start_time: Optional[str] = None  # "HH:MM"
    end_time: Optional[str] = None    # "HH:MM"
    platform: Optional[str] = None
    vehicle_id: Optional[str] = None
    note: Optional[str] = None
    created_at: str = Field(default_factory=now_iso)

    @model_validator(mode="after")
    def _sum_active(self):
        # When per-app active hours are provided, the total is their sum.
        if self.active_by_platform:
            cleaned = {k: round(float(v), 2) for k, v in self.active_by_platform.items() if (v or 0) > 0}
            object.__setattr__(self, "active_by_platform", cleaned or None)
            object.__setattr__(self, "active_hours", round(sum(cleaned.values()), 2) if cleaned else None)
        return self


def clean(doc: dict) -> dict:
    doc = dict(doc)
    doc.pop("_id", None)
    return doc


# ---------------------------------------------------------------------------
# Vehicles — each car keeps its own logbook & deduction
# ---------------------------------------------------------------------------
def _default_vehicle_from_profile(profile: dict) -> dict:
    v = profile.get("vehicle") or {}
    return Vehicle(
        profile_id=profile["profile_id"],
        name=v.get("make_model") or "My Vehicle",
        registration=v.get("registration"),
        make_model=v.get("make_model"),
        year=v.get("year"),
        purchase_price=v.get("purchase_price"),
        fuel_type=v.get("fuel_type"),
        business_use_start=v.get("business_use_start"),
        ownership=profile.get("vehicle_ownership", "own"),
        recurring_payment=profile.get("recurring_payment"),
        opening_odometer=v.get("opening_odometer"),
        opening_odometer_date=v.get("opening_odometer_date"),
        closing_odometer=v.get("closing_odometer"),
        closing_odometer_date=v.get("closing_odometer_date"),
        is_active=True,
    ).model_dump()


async def ensure_vehicles(profile_id: str) -> List[dict]:
    """Return the profile's vehicles, migrating legacy single-vehicle data and
    back-filling vehicle_id on existing trips/expenses the first time."""
    docs = await db.vehicles.find({"profile_id": profile_id}).sort("created_at", 1).to_list(100)
    if not docs:
        profile = await db.profiles.find_one({"profile_id": profile_id}) \
            or Profile(profile_id=profile_id).model_dump()
        default = _default_vehicle_from_profile(clean(profile))
        await db.vehicles.insert_one(dict(default))
        # attach any pre-existing untagged trips/expenses to this first car
        await db.trips.update_many({"profile_id": profile_id, "vehicle_id": None},
                                   {"$set": {"vehicle_id": default["id"]}})
        await db.expenses.update_many({"profile_id": profile_id, "vehicle_id": None},
                                      {"$set": {"vehicle_id": default["id"]}})
        docs = [default]
    docs = [clean(d) for d in docs]
    if not any(d.get("is_active") for d in docs):
        await db.vehicles.update_one({"id": docs[0]["id"]}, {"$set": {"is_active": True}})
        docs[0]["is_active"] = True
    return docs


async def _set_active(profile_id: str, vehicle_id: str):
    await db.vehicles.update_many({"profile_id": profile_id}, {"$set": {"is_active": False}})
    await db.vehicles.update_one({"id": vehicle_id, "profile_id": profile_id},
                                 {"$set": {"is_active": True}})


@api_router.get("/vehicles")
async def list_vehicles(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    return await ensure_vehicles(profile_id)


@api_router.post("/vehicles")
async def add_vehicle(payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    existing = await ensure_vehicles(payload["profile_id"])
    make_first_active = payload.get("is_active") or len(existing) == 0
    obj = Vehicle(**payload)
    obj.is_active = bool(make_first_active)
    await db.vehicles.insert_one(obj.model_dump())
    if obj.is_active:
        await _set_active(obj.profile_id, obj.id)
    return await ensure_vehicles(obj.profile_id)


@api_router.put("/vehicles/{vehicle_id}")
async def update_vehicle(vehicle_id: str, payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    existing = await db.vehicles.find_one({"id": vehicle_id, "profile_id": owner.profile_id})
    if not existing:
        raise HTTPException(404, "vehicle not found")
    base = clean(existing)
    base.update(payload)
    base["id"] = vehicle_id
    obj = Vehicle(**base)
    await db.vehicles.update_one({"id": vehicle_id, "profile_id": owner.profile_id}, {"$set": obj.model_dump()})
    if obj.is_active:
        await _set_active(obj.profile_id, vehicle_id)
    return await ensure_vehicles(obj.profile_id)


@api_router.post("/vehicles/{vehicle_id}/activate")
async def activate_vehicle(vehicle_id: str, owner: Owner = Depends(require_entitled)):
    profile_id = owner.profile_id
    if not await db.vehicles.find_one({"id": vehicle_id, "profile_id": profile_id}):
        raise HTTPException(404, "vehicle not found")
    await _set_active(profile_id, vehicle_id)
    return await ensure_vehicles(profile_id)


@api_router.delete("/vehicles/{vehicle_id}")
async def delete_vehicle(vehicle_id: str, owner: Owner = Depends(require_entitled)):
    profile_id = owner.profile_id
    if not await db.vehicles.find_one({"id": vehicle_id, "profile_id": profile_id}):
        raise HTTPException(404, "vehicle not found")
    all_v = await ensure_vehicles(profile_id)
    if len(all_v) <= 1:
        raise HTTPException(400, "You must keep at least one vehicle")
    was_active = next((v for v in all_v if v["id"] == vehicle_id), {}).get("is_active")
    await db.vehicles.delete_one({"id": vehicle_id, "profile_id": profile_id})
    remaining = await db.vehicles.find({"profile_id": profile_id}).sort("created_at", 1).to_list(100)
    if was_active and remaining:
        await _set_active(profile_id, clean(remaining[0])["id"])
    return await ensure_vehicles(profile_id)


# ---------------------------------------------------------------------------
# Profile
# ---------------------------------------------------------------------------
@api_router.get("/profile")
async def get_profile(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    doc = await db.profiles.find_one({"profile_id": profile_id})
    if not doc:
        prof = Profile(profile_id=profile_id)
        await db.profiles.insert_one(prof.model_dump())
        return clean(prof.model_dump())
    return clean(doc)


@api_router.put("/profile")
async def save_profile(payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    profile_id = owner.profile_id
    existing = await db.profiles.find_one({"profile_id": profile_id})
    base = clean(existing) if existing else Profile(profile_id=profile_id).model_dump()
    base.update(payload)
    base["updated_at"] = now_iso()
    prof = Profile(**base)
    data = prof.model_dump()
    await db.profiles.update_one({"profile_id": profile_id}, {"$set": data}, upsert=True)
    return clean(data)


# ---------------------------------------------------------------------------
# Generic CRUD helpers
# ---------------------------------------------------------------------------
async def _list(coll, profile_id):
    docs = await db[coll].find({"profile_id": profile_id}).sort("date", -1).to_list(2000)
    return [clean(d) for d in docs]


# Trips
@api_router.get("/trips")
async def list_trips(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    return await _list("trips", profile_id)


@api_router.post("/trips")
async def add_trip(payload: dict, owner: Owner = Depends(require_entitled)):
    obj = Trip(**_own_payload(payload, owner))
    # Block the same physical drive being logged twice (manual GPS shift +
    # auto-detect, double taps): reject any trip whose time window overlaps an
    # existing timed trip for this driver. ISO-UTC strings compare correctly.
    if obj.start_time and obj.end_time:
        clash = await db.trips.find_one({
            "profile_id": obj.profile_id,
            "start_time": {"$ne": None, "$lt": obj.end_time},
            "end_time": {"$ne": None, "$gt": obj.start_time},
        })
        if clash:
            raise HTTPException(409, "overlaps an existing trip")
    await db.trips.insert_one(obj.model_dump())
    return clean(obj.model_dump())


@api_router.put("/trips/{item_id}")
async def update_trip(item_id: str, payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    existing = await db.trips.find_one({"id": item_id, "profile_id": owner.profile_id})
    if not existing:
        raise HTTPException(404, "trip not found")
    base = clean(existing); base.update(payload); base["id"] = item_id
    obj = Trip(**base)
    await db.trips.update_one({"id": item_id, "profile_id": owner.profile_id}, {"$set": obj.model_dump()})
    return clean(obj.model_dump())


@api_router.delete("/trips/{item_id}")
async def delete_trip(item_id: str, owner: Owner = Depends(require_entitled)):
    res = await db.trips.delete_one({"id": item_id, "profile_id": owner.profile_id})
    if not res.deleted_count:
        raise HTTPException(404, "trip not found")
    return {"ok": True}


# Income
@api_router.get("/income")
async def list_income(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    return await _list("income", profile_id)


@api_router.post("/income")
async def add_income(payload: dict, owner: Owner = Depends(require_entitled)):
    obj = Income(**_own_payload(payload, owner))
    await db.income.insert_one(obj.model_dump())
    return clean(obj.model_dump())


@api_router.put("/income/{item_id}")
async def update_income(item_id: str, payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    existing = await db.income.find_one({"id": item_id, "profile_id": owner.profile_id})
    if not existing:
        raise HTTPException(404, "income not found")
    base = clean(existing); base.update(payload); base["id"] = item_id
    obj = Income(**base)
    await db.income.update_one({"id": item_id, "profile_id": owner.profile_id}, {"$set": obj.model_dump()})
    return clean(obj.model_dump())


@api_router.delete("/income/{item_id}")
async def delete_income(item_id: str, owner: Owner = Depends(require_entitled)):
    res = await db.income.delete_one({"id": item_id, "profile_id": owner.profile_id})
    if not res.deleted_count:
        raise HTTPException(404, "income not found")
    return {"ok": True}


# Expenses
def _store_expense(payload: dict) -> tuple:
    """Validate, hash and normalise. ``keep_with`` is not stored on the row;
    the caller records the pair after the id exists."""
    data = dict(payload)
    keep_with = [str(x) for x in (data.pop("keep_with", None) or []) if x]
    data.pop("exclude_id", None)
    data.pop("image_base64", None)
    data.pop("duplicate", None)
    data.pop("duplicate_skipped", None)
    obj = Expense(**data)
    stored = obj.model_dump()
    stored = receipt_dupes.enrich_expense(stored, keep_hashes_without_image=False)
    stored.pop("_time_mins", None)
    return stored, keep_with


async def _candidate_expenses(profile_id: str) -> list:
    docs = await db.expenses.find({"profile_id": profile_id}, {"receipt_image": 0}).to_list(2000)
    return [clean(d) for d in docs]


async def _with_thumb(profile_id: str, report: dict) -> Optional[dict]:
    if not report or not report.get("level"):
        return None
    match = dict(report.get("match") or {})
    if match.get("id"):
        full = await db.expenses.find_one({"id": match["id"], "profile_id": profile_id})
        image = (full or {}).get("receipt_image")
        match["has_receipt"] = bool(image)
        thumb = receipt_dupes.thumb_base64(image)
        if thumb:
            match["thumb"] = thumb
    return {
        "skipped": False,
        "level": report["level"],
        "reason": report["reason"],
        "distance": report.get("distance"),
        "match": match,
    }


async def _remember_keeps(profile_id: str, new_id: str, other_ids: list) -> list:
    """Record that this driver wants both expenses kept. The pair is not flagged again."""
    linked = []
    for oid in other_ids:
        if not oid or oid == new_id or oid in linked:
            continue
        other = await db.expenses.find_one({"id": oid, "profile_id": profile_id}, {"receipt_image": 0})
        if not other:
            continue
        linked.append(oid)
        await db.expenses.update_one(
            {"id": oid, "profile_id": profile_id},
            {"$set": {"dupe_keep_with": receipt_dupes.remembered_keep_ids(other.get("dupe_keep_with"), new_id)}},
        )
    return linked


@api_router.get("/expenses")
async def list_expenses(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    # Receipt photos are large base64 blobs — leave them out of the list and
    # just flag which expenses have one. The photo loads via GET /expenses/{id}.
    docs = await db.expenses.find({"profile_id": profile_id}).sort("date", -1).to_list(2000)
    out = []
    for d in docs:
        d = clean(d)
        d["has_receipt"] = bool(d.pop("receipt_image", None) or "")
        out.append(d)
    return out


@api_router.post("/expenses/check")
async def check_expense(payload: dict, owner: Owner = Depends(require_entitled)):
    """Review-screen check. Does not save and does not call the vision model."""
    payload = _own_payload(dict(payload or {}), owner)
    keep_with = payload.pop("keep_with", None) or []
    exclude_id = payload.pop("exclude_id", None)
    image = payload.pop("image_base64", None)
    if image and not payload.get("receipt_image"):
        payload["receipt_image"] = image
    _limit_receipt(payload.get("receipt_image"))
    prepared = receipt_dupes.enrich_expense(payload, keep_hashes_without_image=True)
    report = receipt_dupes.match_expense(
        prepared, await _candidate_expenses(owner.profile_id), keep_with=keep_with, exclude_id=exclude_id)
    duplicate = await _with_thumb(owner.profile_id, report)
    return {
        "skipped": report["skipped"],
        "level": report["level"],
        "reason": report["reason"],
        "distance": report.get("distance"),
        "match": (duplicate or {}).get("match") if duplicate else None,
        "duplicate": duplicate,
        "candidate": {
            "image_sha256": prepared.get("image_sha256"),
            "image_dhash": prepared.get("image_dhash"),
            "image_ahash": prepared.get("image_ahash"),
            "image_dhash_rots": prepared.get("image_dhash_rots"),
            "image_ahash_rots": prepared.get("image_ahash_rots"),
        },
    }


@api_router.post("/expenses/backfill")
async def backfill_expenses(owner: Owner = Depends(require_entitled)):
    """Fill hashes and normalised fields for this driver's existing receipt images.
    Safe to call twice; the second call changes nothing."""
    docs = [clean(d) for d in await db.expenses.find({"profile_id": owner.profile_id}).to_list(5000)]
    result = receipt_dupes.backfill_documents(docs)
    original_ids = {id(d) for d in docs}
    changed = 0
    for doc in result["documents"]:
        if id(doc) in original_ids:
            continue
        stored = dict(doc)
        stored.pop("_time_mins", None)
        await db.expenses.update_one(
            {"id": stored["id"], "profile_id": owner.profile_id}, {"$set": stored})
        changed += 1
    return {"updated": changed, "unchanged": len(docs) - changed}


@api_router.get("/expenses/{item_id}")
async def get_expense(item_id: str, owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    doc = await db.expenses.find_one({"id": item_id, "profile_id": profile_id})
    if not doc:
        raise HTTPException(404, "expense not found")
    return clean(doc)


@api_router.post("/expenses")
async def add_expense(payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    _limit_receipt(payload.get("receipt_image"))
    stored, keep_with = _store_expense(payload)
    report = receipt_dupes.match_expense(
        stored, await _candidate_expenses(owner.profile_id), keep_with=keep_with)
    await db.expenses.insert_one(stored)
    if keep_with:
        linked = await _remember_keeps(owner.profile_id, stored["id"], keep_with)
        if linked:
            stored["dupe_keep_with"] = linked
            await db.expenses.update_one(
                {"id": stored["id"], "profile_id": owner.profile_id},
                {"$set": {"dupe_keep_with": linked}})
            report = receipt_dupes.match_expense(
                stored, await _candidate_expenses(owner.profile_id),
                keep_with=linked, exclude_id=stored["id"])
    # Likely and possible matches are information. Saving is never rejected.
    body = receipt_dupes.attach_duplicate(stored, report)
    duplicate = await _with_thumb(owner.profile_id, report)
    body["duplicate"] = duplicate
    if duplicate is None:
        body["duplicate_skipped"] = bool(report.get("skipped"))
    return body


@api_router.put("/expenses/{item_id}")
async def update_expense(item_id: str, payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    _limit_receipt(payload.get("receipt_image"))
    existing = await db.expenses.find_one({"id": item_id, "profile_id": owner.profile_id})
    if not existing:
        raise HTTPException(404, "expense not found")
    base = clean(existing)
    base.update(payload)
    base["id"] = item_id
    stored, keep_with = _store_expense(base)
    stored["id"] = item_id
    await db.expenses.update_one({"id": item_id, "profile_id": owner.profile_id}, {"$set": stored})
    if keep_with:
        linked = await _remember_keeps(owner.profile_id, item_id, keep_with)
        if linked:
            merged = list(dict.fromkeys([*(stored.get("dupe_keep_with") or []), *linked]))
            stored["dupe_keep_with"] = merged
            await db.expenses.update_one(
                {"id": item_id, "profile_id": owner.profile_id},
                {"$set": {"dupe_keep_with": merged}})
    report = receipt_dupes.match_expense(
        stored, await _candidate_expenses(owner.profile_id), keep_with=keep_with, exclude_id=item_id)
    body = receipt_dupes.attach_duplicate(stored, report)
    body["duplicate"] = await _with_thumb(owner.profile_id, report)
    return body


@api_router.delete("/expenses/{item_id}")
async def delete_expense(item_id: str, owner: Owner = Depends(require_entitled)):
    res = await db.expenses.delete_one({"id": item_id, "profile_id": owner.profile_id})
    if not res.deleted_count:
        raise HTTPException(404, "expense not found")
    return {"ok": True}


# Shifts — manually logged online hours
@api_router.get("/shifts")
async def list_shifts(owner: Owner = Depends(require_owner)):
    profile_id = owner.profile_id
    return await _list("shifts", profile_id)


@api_router.post("/shifts")
async def add_shift(payload: dict, owner: Owner = Depends(require_entitled)):
    obj = Shift(**_own_payload(payload, owner))
    await db.shifts.insert_one(obj.model_dump())
    return clean(obj.model_dump())


@api_router.put("/shifts/{item_id}")
async def update_shift(item_id: str, payload: dict, owner: Owner = Depends(require_entitled)):
    payload = _own_payload(payload, owner)
    existing = await db.shifts.find_one({"id": item_id, "profile_id": owner.profile_id})
    if not existing:
        raise HTTPException(404, "shift not found")
    base = clean(existing); base.update(payload); base["id"] = item_id
    obj = Shift(**base)
    await db.shifts.update_one({"id": item_id, "profile_id": owner.profile_id}, {"$set": obj.model_dump()})
    return clean(obj.model_dump())


@api_router.delete("/shifts/{item_id}")
async def delete_shift(item_id: str, owner: Owner = Depends(require_entitled)):
    res = await db.shifts.delete_one({"id": item_id, "profile_id": owner.profile_id})
    if not res.deleted_count:
        raise HTTPException(404, "shift not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Reports / dashboard
# ---------------------------------------------------------------------------
async def _load_all(profile_id):
    profile = await db.profiles.find_one({"profile_id": profile_id})
    if not profile:
        profile = Profile(profile_id=profile_id).model_dump()
    vehicles = await ensure_vehicles(profile_id)
    trips = await db.trips.find({"profile_id": profile_id}).to_list(5000)
    income = await db.income.find({"profile_id": profile_id}).to_list(5000)
    # receipt_image (base64) is never needed for reports — skip it to keep
    # these hot endpoints fast and light on memory.
    expenses = await db.expenses.find({"profile_id": profile_id}, {"receipt_image": 0}).to_list(5000)
    return (clean(profile), [clean(t) for t in trips],
            [clean(i) for i in income], [clean(e) for e in expenses], vehicles)


@api_router.get("/reports")
async def reports(owner: Owner = Depends(require_owner),
                  period: str = Query("quarter"),
                  ref_date: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    return taxlib.compute_report(profile, trips, income, expenses, period, ref, vehicles)


@api_router.get("/reports/analytics")
async def reports_analytics(owner: Owner = Depends(require_owner),
                            start: str = Query(...), end: str = Query(...),
                            providers: Optional[str] = Query(None),
                            vehicle_id: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    shifts = [clean(s) for s in await db.shifts.find({"profile_id": profile_id}).to_list(5000)]
    s = taxlib.parse_date(start)
    e = taxlib.parse_date(end) + timedelta(days=1)  # make end inclusive of the selected day
    prov = [p for p in providers.split(",") if p] if providers else None
    return taxlib.compute_analytics(profile, trips, income, expenses, shifts, vehicles,
                                    s, e, prov, vehicle_id or None)


@api_router.get("/dashboard")
async def dashboard(owner: Owner = Depends(require_owner), ref_date: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    return taxlib.dashboard(profile, trips, income, expenses, ref, vehicles)


@api_router.get("/performance")
async def performance(owner: Owner = Depends(require_owner), ref_date: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    shifts = [clean(s) for s in await db.shifts.find({"profile_id": profile_id}).to_list(5000)]
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    return taxlib.performance(profile, trips, income, expenses, ref, shifts=shifts)


@api_router.get("/insights")
async def insights(owner: Owner = Depends(require_owner), ref_date: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    shifts = [clean(s) for s in await db.shifts.find({"profile_id": profile_id}).to_list(5000)]
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    return taxlib.insights(profile, income, expenses, shifts, ref)


@api_router.get("/money")
async def money(owner: Owner = Depends(require_owner), period: str = Query("week"),
                ref_date: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    shifts = [clean(s) for s in await db.shifts.find({"profile_id": profile_id}).to_list(5000)]
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    return taxlib.money_overview(profile, trips, income, expenses, shifts, ref,
                                 period=period, vehicles=vehicles)


@api_router.get("/tax-mileage")
async def tax_mileage(owner: Owner = Depends(require_owner), ref_date: Optional[str] = Query(None),
                      vehicle_id: Optional[str] = Query(None)):
    """Full Tax Mileage engine: today, FY summary, ATO logbook, method
    comparison (logbook vs cents-per-km) and odometer reconciliation."""
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    return taxlib.tax_mileage(profile, trips, income, expenses, ref,
                              vehicles=vehicles, vehicle_id=vehicle_id)


@api_router.get("/export")
async def export_csv(owner: Owner = Depends(require_owner_or_ticket),
                     period: str = Query("quarter"),
                     ref_date: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    rep = taxlib.compute_report(profile, trips, income, expenses, period, ref, vehicles)
    start = taxlib.parse_date(rep["period_start"])
    end = taxlib.parse_date(rep["period_end"])

    def in_p(row):
        d = taxlib.parse_date(row["date"])
        return start <= d < end

    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["GigTax export", rep["period_label"]])
    w.writerow([])
    w.writerow(["Type", "Date", "Description", "Category/Platform",
                "Amount (AUD)", "Tax treatment"])
    for i in income:
        if in_p(i):
            w.writerow(["Income", i["date"], i.get("note") or "", i.get("platform") or "",
                        f"{i['amount']:.2f}", i.get("tax_treatment", "inclusive")])
    for e in expenses:
        if in_p(e):
            w.writerow(["Expense", e["date"], e.get("merchant") or "", e.get("category", ""),
                        f"-{e['amount']:.2f}", e.get("tax_treatment", "inclusive")])
    for t in trips:
        if in_p(t):
            w.writerow(["Trip", t["date"], t.get("note") or "",
                        t.get("type", "business"), f"{t['distance_km']} km", ""])
    # calculated recurring payment as its own line (exists in no logged entry)
    rp = rep["vehicle_deduction"]["recurring_payment_gross"]
    if rp:
        w.writerow(["Recurring vehicle payment (calculated)", rep["period_label"],
                    "Elapsed cycles × amount", profile.get("vehicle_ownership", ""),
                    f"-{rp:.2f}", "inclusive"])
    w.writerow([])
    w.writerow(["--- Summary ---"])
    w.writerow(["Total income", f"{rep['total_income']:.2f}"])
    w.writerow(["Total deductions", f"{rep['total_deductions']:.2f}"])
    w.writerow(["Net profit", f"{rep['net_profit']:.2f}"])
    w.writerow(["Business-use %", rep["business_use_pct"]])
    if rep["show_bas"]:
        w.writerow(["G1 (total sales incl GST)", f"{rep['bas']['G1']:.2f}"])
        w.writerow(["1A (GST on sales)", f"{rep['bas']['1A']:.2f}"])
        w.writerow(["1B (GST on purchases)", f"{rep['bas']['1B']:.2f}"])
        w.writerow(["Net GST (1A-1B)", f"{rep['bas']['net_gst']:.2f}"])

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]), media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=gigtax_{period}.csv"})


@api_router.get("/export-mileage")
async def export_mileage_csv(owner: Owner = Depends(require_owner_or_ticket),
                             ref_date: Optional[str] = Query(None),
                             vehicle_id: Optional[str] = Query(None)):
    profile_id = owner.profile_id
    profile, trips, income, expenses, vehicles = await _load_all(profile_id)
    ref = taxlib.parse_date(ref_date) if ref_date else date.today()
    tm = taxlib.tax_mileage(profile, trips, income, expenses, ref,
                            vehicles=vehicles, vehicle_id=vehicle_id)
    v = tm["vehicle"] or {}
    fy = tm["financial_year"]
    lb = tm["logbook"]
    mc = tm["method_comparison"]
    odo = tm["odometer"]

    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["GigTax — Motor Vehicle Report", f"FY {fy['label']}"])
    w.writerow([])
    w.writerow(["Vehicle", v.get("make_model") or ""])
    w.writerow(["Registration", v.get("registration") or ""])
    w.writerow(["Year", v.get("year") or ""])
    w.writerow(["Fuel type", v.get("fuel_type") or ""])
    w.writerow(["Opening odometer", odo.get("opening") or ""])
    w.writerow(["Closing odometer", odo.get("closing") or ""])
    w.writerow(["Odometer kilometres", odo.get("odometer_km") or ""])
    w.writerow(["GPS kilometres", odo.get("gps_km")])
    w.writerow([])
    w.writerow(["Total kilometres (FY)", fy["total_km"]])
    w.writerow(["Business kilometres (FY)", fy["business_km"]])
    w.writerow(["Private kilometres (FY)", fy["private_km"]])
    w.writerow(["Business-use %", fy["business_pct"]])
    w.writerow([])
    if lb.get("available"):
        w.writerow(["--- ATO Logbook (12-week) ---"])
        w.writerow(["Period", lb["period_label"]])
        w.writerow(["Business %", lb["business_pct"]])
        w.writerow(["Journeys", lb["journey_count"]])
        w.writerow([])
        w.writerow(["Date", "From", "To", "Distance (km)", "Business (km)", "Type", "Purpose"])
        for j in lb.get("journeys", []):
            w.writerow([j["date_label"], j.get("from_label") or "", j.get("to_label") or "",
                        j["distance_km"], j["business_km"], j["type"], j.get("purpose") or ""])
        w.writerow([])
    w.writerow(["--- Method comparison ---"])
    w.writerow(["Logbook deduction", f"{mc['logbook']['deduction']:.2f}",
                f"({mc['logbook']['business_pct']}% of ${mc['logbook']['eligible_expenses']:.2f})"])
    w.writerow(["Cents per km deduction", f"{mc['cents_per_km']['deduction']:.2f}",
                f"({mc['cents_per_km']['rate_cents']}c x {mc['cents_per_km']['claimable_km']:.0f} km)"])
    w.writerow(["Recommended method", mc["recommend_label"], f"better by ${mc['difference']:.2f}"])
    w.writerow([])
    w.writerow([mc["disclaimer"]])

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]), media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=gigtax_motor_vehicle.csv"})


# ---------------------------------------------------------------------------
# AI receipt scanning
# ---------------------------------------------------------------------------
MAX_RECEIPT_CHARS = 8_000_000  # ~6 MB of image bytes once base64-decoded


def _limit_receipt(image: Optional[str]) -> None:
    if image and len(image) > MAX_RECEIPT_CHARS:
        raise HTTPException(413, "Receipt image is too large")


class ScanRequest(BaseModel):
    image_base64: str


def _scan_text(data: dict, key: str, limit: int = 80) -> Optional[str]:
    value = data.get(key)
    if value is None:
        return None
    text = str(value).strip()
    return text[:limit] if text else None


@api_router.post("/receipts/scan")
async def scan_receipt(req: ScanRequest, owner: Owner = Depends(require_entitled)):
    _limit_receipt(req.image_base64)
    _reject_demo_premium(owner)
    import json as _json

    try:
        raw = receipt_dupes.decode_image_b64(req.image_base64)
    except Exception:
        raise HTTPException(400, "Receipt image is unreadable")
    # Exact file and perceptual matches are decided here, before any paid vision call.
    plan = receipt_dupes.plan_paid_scan(raw, await _candidate_expenses(owner.profile_id))
    if plan["skip"]:
        match = (plan["duplicate"].get("match") or {})
        duplicate = await _with_thumb(owner.profile_id, plan["duplicate"])
        return {
            "amount": match.get("amount"),
            "date": match.get("date") or date.today().isoformat(),
            "merchant": match.get("merchant") or "",
            "category": match.get("category") if match.get("category") in ("fuel", "tolls", "vehicle", "phone", "other") else "other",
            "liters": match.get("liters"),
            "gst": match.get("gst"),
            "txn_time": match.get("txn_time") or None,
            "receipt_number": match.get("receipt_number"),
            "abn": match.get("abn"),
            "card_last4": match.get("card_last4"),
            "pump": match.get("pump"),
            "scan_skipped": True,
            "duplicate": duplicate,
        }

    _rate_limit(f"ai:{owner.profile_id}", "AI_RATE_LIMIT", 30)
    system = (
        "You are a receipt data extractor for an Australian gig-driver tax app. "
        "Extract fields from the receipt image and respond with ONLY a compact JSON "
        "object, no markdown, no prose. Schema: "
        '{"amount": number (total incl GST, no currency symbol), '
        '"date": "YYYY-MM-DD" (best guess, today if unclear), '
        '"txn_time": "HH:MM" or null (24-hour time printed on the receipt), '
        '"merchant": string, '
        '"gst": number|null (the GST/tax amount printed on the invoice; null if the invoice shows NO GST), '
        '"liters": number|null (fuel volume in litres for FUEL receipts, e.g. 42.15; null for non-fuel), '
        '"receipt_number": string|null (receipt, invoice or docket number), '
        '"abn": string|null (11-digit Australian Business Number printed on the receipt), '
        '"card_last4": string|null (last 4 card digits only), '
        '"pump": string|null (fuel pump number, null if it is not printed), '
        '"category": one of "fuel","tolls","vehicle","phone","other"}. '
        "Map petrol/servo/gas -> fuel; car service/tyres/repairs/parts -> vehicle; "
        "toll/etoll/linkt -> tolls; telco/mobile/data -> phone; everything else -> other."
    )
    img = req.image_base64
    media_type = "image/jpeg"
    if "," in img and img.strip().startswith("data:"):
        header, img = img.split(",", 1)
        mt = header[5:].split(";", 1)[0]
        if mt in ("image/jpeg", "image/png", "image/gif", "image/webp"):
            media_type = mt
    elif img.startswith("iVBOR"):
        media_type = "image/png"
    try:
        resp = await anthropic_client().messages.create(
            model=ANTHROPIC_VISION_MODEL, max_tokens=512, system=system,
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": img}},
                {"type": "text", "text": "Extract the receipt fields as JSON."},
            ]}],
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("receipt scan failed")
        raise HTTPException(502, "Receipt scan failed")

    resp = _claude_text(resp)
    text = resp if isinstance(resp, str) else str(resp)
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:]
    try:
        s = text.index("{"); en = text.rindex("}") + 1
        data = _json.loads(text[s:en])
    except Exception:
        data = {}
    cat = data.get("category", "other")
    if cat not in ("fuel", "tolls", "vehicle", "phone", "other"):
        cat = "other"
    liters = data.get("liters")
    try:
        liters = round(float(liters), 2) if liters not in (None, "") and cat == "fuel" else None
    except (TypeError, ValueError):
        liters = None
    gst = data.get("gst")
    try:
        gst = round(float(gst), 2) if gst not in (None, "") else None
    except (TypeError, ValueError):
        gst = None
    txn = _scan_text(data, "txn_time", 16)
    txn_mins = receipt_dupes.parse_time_mins(txn)
    return {
        "amount": data.get("amount"),
        "date": data.get("date") or date.today().isoformat(),
        "merchant": data.get("merchant") or "",
        "category": cat,
        "liters": liters,
        "gst": gst,
        "txn_time": receipt_dupes.mins_to_hhmm(txn_mins),
        "receipt_number": _scan_text(data, "receipt_number"),
        "abn": _scan_text(data, "abn", 20),
        "card_last4": _scan_text(data, "card_last4", 8),
        "pump": _scan_text(data, "pump", 16),
        "scan_skipped": False,
    }


# ---------------------------------------------------------------------------
# AI tax assistant — grounded ONLY in verified ATO/IRS knowledge base
# ---------------------------------------------------------------------------
class AskRequest(BaseModel):
    question: str
    country: Optional[str] = "AU"
    history: Optional[List[dict]] = None  # [{role: "user"|"assistant", text: str}]


@api_router.post("/ask")
async def ask_assistant(req: AskRequest, owner: Owner = Depends(require_entitled)):
    _reject_demo_premium(owner)
    _rate_limit(f"ai:{owner.profile_id}", "AI_RATE_LIMIT", 30)
    from tax_kb import kb_for

    country = (req.country or "AU").upper()
    authority = "the ATO (Australian Taxation Office)" if country != "US" else "the IRS (Internal Revenue Service)"
    kb = kb_for(country)

    system = (
        "You are the GigTax Assistant, a tax helper for gig-economy rideshare and "
        f"delivery drivers in {'Australia' if country != 'US' else 'the United States'}. "
        f"You answer questions using ONLY the VERIFIED KNOWLEDGE BASE below, which is based on {authority} guidance.\n\n"
        "STRICT RULES:\n"
        "1. Use ONLY the facts in the VERIFIED KNOWLEDGE BASE. Never use outside knowledge, never guess, never browse the web.\n"
        "2. If the answer is not covered by the knowledge base, say clearly: \"That's not in my verified "
        f"{authority} sources — please check with a registered tax professional.\" Do not attempt an answer from general knowledge.\n"
        "3. When you state a rule or rate, mention the section it came from (e.g. \"cents-per-km method\") and the year for any rate, and note that rates are updated each year.\n"
        "4. Focus on what IS and what is NOT claimable/deductible. Be concise, plain-English, and practical.\n"
        "5. Never invent dollar figures for the driver's personal return. This is general guidance, not personal tax advice; remind them to confirm with a registered tax agent before lodging/filing.\n"
        "6. Keep answers short (a few sentences or a short bullet list). Do not output JSON or markdown headers.\n\n"
        "=== VERIFIED KNOWLEDGE BASE (your ONLY source of truth) ===\n"
        f"{kb}\n"
        "=== END KNOWLEDGE BASE ==="
    )

    # Light multi-turn context: prepend a short transcript of recent messages.
    transcript = ""
    for m in (req.history or [])[-6:]:
        role = "Driver" if m.get("role") == "user" else "Assistant"
        txt = str(m.get("text", "")).strip()
        if txt:
            transcript += f"{role}: {txt}\n"

    user_text = req.question.strip()
    if transcript:
        user_text = (
            "Conversation so far (for context only):\n" + transcript +
            "\nNow answer the driver's latest question:\n" + req.question.strip()
        )

    try:
        resp = _claude_text(await anthropic_client().messages.create(
            model=ANTHROPIC_MODEL, max_tokens=1024, system=system,
            messages=[{"role": "user", "content": user_text}],
        ))
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("ask assistant failed")
        raise HTTPException(502, "Assistant failed")

    answer = resp if isinstance(resp, str) else str(resp)
    return {"answer": answer.strip(), "country": country}


@api_router.get("/")
async def root():
    return {"message": "GigTax API", "market": "AU"}


app.include_router(api_router)
app.include_router(subscription_router)
import ue_guarantee  # noqa: E402
app.include_router(ue_guarantee.build_router(db, require_owner, require_owner_or_ticket, _own_payload, require_entitled))

_cors = [o.strip() for o in os.environ.get(
    "CORS_ORIGINS", "https://driversgigtax.app,https://www.driversgigtax.app").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_credentials="*" not in _cors,
    allow_origins=_cors,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("shutdown")
async def shutdown_db_client():
    await db.close()
