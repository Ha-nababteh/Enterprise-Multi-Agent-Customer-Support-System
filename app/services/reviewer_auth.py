"""Reviewer sign-in: one shared password and a signed, expiring cookie."""
import hashlib, hmac, time
from fastapi import HTTPException, Request
from app.config import settings
from app.services.limiter import FailureLimiter

COOKIE = 'reviewer_session'
SESSION_SECONDS = 8 * 3600
limiter = FailureLimiter()


def _sign(expires):
    # The key comes from the password, so changing the password ends every session.
    key = hashlib.sha256(('reviewer-session:' + settings.reviewer_password).encode()).digest()
    return hmac.new(key, str(expires).encode(), hashlib.sha256).hexdigest()


def new_session():
    expires = int(time.time()) + SESSION_SECONDS
    return f'{expires}.{_sign(expires)}'


def valid_session(token):
    expires, _, signature = (token or '').partition('.')
    if not settings.reviewer_password or not (expires.isascii() and expires.isdigit()): return False
    return hmac.compare_digest(signature.encode(), _sign(expires).encode()) and int(expires) > time.time()


def check_password(password, client):
    if not settings.reviewer_password:
        raise HTTPException(503, 'Set REVIEWER_PASSWORD in .env to enable the review desk.')
    limiter.check(client)
    if not hmac.compare_digest(password.encode(), settings.reviewer_password.encode()):
        limiter.fail(client)
        raise HTTPException(401, 'Wrong password.')
    limiter.clear(client)


def require_reviewer(request: Request):
    if not valid_session(request.cookies.get(COOKIE)):
        raise HTTPException(401, 'Reviewer sign-in required.')
