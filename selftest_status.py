"""Self-test for the compression count in /autohandoff status. Needs no Hermes install:
  python selftest_status.py"""
import importlib.util
import tempfile
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("handoff_notes", HERE / "__init__.py")
hn = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hn)

with tempfile.TemporaryDirectory() as tmp:
    hn.HANDOFF_DIR = Path(tmp)
    hn.HANDOFF_AFTER = 2
    day = Path(tmp) / "2026-12-17"
    day.mkdir()
    for n in (1, 2, 10):  # c10 must sort after c2
        (day / f"000000-s1-c{n}.md").write_text("summary\n", encoding="utf-8")
    hn._runner = SimpleNamespace(session_store=SimpleNamespace(_entries={"k": SimpleNamespace(session_id="s1")}))

    assert hn._autohandoff_command("status", "k").endswith("Compressions since the last handoff: 3 of 2.")
    # A continued note closes the window: only the notes after it count.
    (day / "000000-s1-c2.md").write_text("summary\n" + hn._CONTINUED_MARK + "\n", encoding="utf-8")
    assert hn._autohandoff_command("status", "k").endswith("1 of 2.")
    # Unknown chat: no count. No gateway: no count, and the gateway note.
    assert hn._autohandoff_command("status", "other") == "Auto-handoff is on for this chat."
    hn._runner = None
    assert hn._autohandoff_command("status", "k") == "Auto-handoff is on for this chat (no gateway in this process)."

print("selftest_status: OK")
