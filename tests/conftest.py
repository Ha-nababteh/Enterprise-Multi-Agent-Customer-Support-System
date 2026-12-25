"""These tests run offline: no database, AWS or Pinecone access is needed."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
