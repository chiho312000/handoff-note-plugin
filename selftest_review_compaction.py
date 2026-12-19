"""Self-test: a compaction made by the post-turn background review (a fork sharing the chat's session_id)
saves no handoff note; the chat's own compaction still does (2026-12-18 c19). Run with Hermes's own interpreter:
  <Hermes python.exe> selftest_review_compaction.py"""
import importlib.util
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(Path.home() / "AppData" / "Local" / "hermes" / "hermes-agent"))
import hermes_bootstrap  # noqa: E402,F401
spec = importlib.util.spec_from_file_location("handoff_notes", HERE / "__init__.py")
hn = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hn)

call = {"aux_task": "compression", "session_id": "s1", "platform": "telegram", "finish_reason": "stop",
        "response": {"assistant_message": {"content": "## Goal\nsummary"}}, "usage": {}}

with tempfile.TemporaryDirectory() as tmp:
    hn.HANDOFF_DIR = Path(tmp)
    hn._active_profile_is_ours = lambda: True

    hn._from_review = lambda sid: True
    hn.on_post_auxiliary_call(**call)
    assert not list(Path(tmp).rglob("*.md")), "a review compaction must not save a note"
    assert "s1" not in hn._pending

    hn._from_review = lambda sid: False
    hn.on_post_auxiliary_call(**call)
    notes = list(Path(tmp).rglob("*-s1-c*.md"))
    assert len(notes) == 1, f"the chat's own compaction must save one note, got {notes}"
    assert hn._pending.get("s1") == notes[0]

print("selftest_review_compaction: OK")
