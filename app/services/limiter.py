"""Slows down password guessing. Counts are kept in memory, per server process."""
import time
from fastapi import HTTPException


class FailureLimiter:
    def __init__(self, limit=5, window=300):
        self.limit, self.window, self.failures = limit, window, {}

    def check(self, client):
        now = time.time()
        recent = [t for t in self.failures.get(client, []) if now - t < self.window]
        if recent: self.failures[client] = recent
        else: self.failures.pop(client, None)
        if len(recent) >= self.limit:
            raise HTTPException(429, 'Too many attempts. Try again in a few minutes.')

    def fail(self, client): self.failures.setdefault(client, []).append(time.time())

    def clear(self, client): self.failures.pop(client, None)
