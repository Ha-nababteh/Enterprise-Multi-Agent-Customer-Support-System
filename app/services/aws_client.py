"""Build AWS Bedrock clients from .env settings (no terminal exports needed)."""
from functools import lru_cache
import boto3
from botocore.config import Config
from app.config import settings

# A stalled call is retried instead of holding the customer for boto3's default 60 seconds.
_CONFIG = Config(connect_timeout=5, read_timeout=20, retries={"mode": "standard", "total_max_attempts": 3})

def _client(service):
    kwargs = {"region_name": settings.aws_region, "config": _CONFIG}
    if settings.aws_access_key_id and settings.aws_secret_access_key:
        kwargs["aws_access_key_id"] = settings.aws_access_key_id
        kwargs["aws_secret_access_key"] = settings.aws_secret_access_key
        if settings.aws_session_token:
            kwargs["aws_session_token"] = settings.aws_session_token
    elif settings.aws_access_key_id or settings.aws_secret_access_key:
        raise ValueError("Set both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in .env")
    return boto3.client(service, **kwargs)

# Clients are thread-safe. Sharing one keeps its connections open between calls.
@lru_cache(maxsize=1)
def bedrock_runtime_client():
    return _client("bedrock-runtime")

@lru_cache(maxsize=1)
def bedrock_client():
    return _client("bedrock")
