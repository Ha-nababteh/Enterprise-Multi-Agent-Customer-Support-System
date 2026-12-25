"""Customer accounts: salted password hashes and sessions stored in PostgreSQL."""
import hashlib, hmac, secrets
from fastapi import HTTPException, Request
from app.config import settings
from app.db import connect
from app.services.limiter import FailureLimiter

COOKIE = 'customer_session'
SESSION_SECONDS = 7 * 24 * 3600
limiter = FailureLimiter()


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    return salt.hex() + ':' + hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def password_matches(password, stored):
    return hmac.compare_digest(hash_password(password, bytes.fromhex(stored.split(':')[0])), stored)


_UNKNOWN = hash_password(secrets.token_hex(16))  # checked for unknown emails, so they take as long as known ones


def _digest(token): return hashlib.sha256(token.encode()).hexdigest()


def set_demo_password():
    """Give the demo customers the password from .env. Without one, nobody can sign in."""
    with connect() as c:
        for row in c.execute('SELECT email,password_hash FROM customers').fetchall():
            stored, password = row['password_hash'], settings.demo_customer_password
            if password and stored and password_matches(password, stored): continue
            c.execute('UPDATE customers SET password_hash=%s WHERE email=%s', (hash_password(password) if password else None, row['email']))
            c.execute('DELETE FROM customer_sessions WHERE email=%s', (row['email'],))
        c.execute('DELETE FROM customer_sessions WHERE expires_at<now()')


def sign_in(email, password, client):
    """Return a new session token, or raise. The database keeps only a digest of the token."""
    if not settings.demo_customer_password:
        raise HTTPException(503, 'Set DEMO_CUSTOMER_PASSWORD in .env to enable customer sign-in.')
    limiter.check(client)
    email = email.strip().lower()
    with connect() as c:
        row = c.execute('SELECT password_hash FROM customers WHERE email=%s', (email,)).fetchone()
        stored = row and row['password_hash']
        if not password_matches(password, stored or _UNKNOWN) or not stored:
            limiter.fail(client)
            raise HTTPException(401, 'Wrong email or password.')
        token = secrets.token_urlsafe(32)
        c.execute("INSERT INTO customer_sessions(token_hash,email,expires_at) VALUES(%s,%s,now()+%s*interval '1 second')", (_digest(token), email, SESSION_SECONDS))
    limiter.clear(client)
    return token


def sign_out(token):
    if token:
        with connect() as c: c.execute('DELETE FROM customer_sessions WHERE token_hash=%s', (_digest(token),))


def current_customer(request: Request):
    """The signed-in customer, or None for a guest."""
    token = request.cookies.get(COOKIE)
    if not token: return None
    with connect() as c:
        return c.execute('SELECT u.email,u.name,u.name_ar FROM customer_sessions s JOIN customers u USING(email) WHERE s.token_hash=%s AND s.expires_at>now()', (_digest(token),)).fetchone()
