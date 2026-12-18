"""Self-test: after the handoff is written, the post-turn background skill review (a fork sharing the
session_id) may call tools; the live chat stays blocked. Run with Hermes's own interpreter:
  <Hermes python.exe> selftest_review.py"""
import importlib.util
import sys
import tempfile
import threading
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(Path.home() / "AppData" / "Local" / "hermes" / "hermes-agent"))
import hermes_bootstrap  # noqa: E402,F401
spec = importlib.util.spec_from_file_location("handoff_notes", HERE / "__init__.py")
hn = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hn)

with tempfile.TemporaryDirectory() as tmp:
    note = Path(tmp) / "n-s1-c2.md"
    note.write_text("---\nsession: s1\n---\nsummary\n\n# Handoff — now\nnext\n", encoding="utf-8")
    hn._finished["s1"] = note
    hn._active_profile_is_ours = lambda: True

    run = SimpleNamespace(request_done=threading.Event())
    agent = SimpleNamespace(_background_review_run=run)
    runner = SimpleNamespace(session_store=SimpleNamespace(_entries={"k": SimpleNamespace(session_id="s1")}),
                             _agent_cache={"k": (agent,)}, _running_agents={})
    hn._runner = runner
    call = dict(session_id="s1", tool_name="skill_manage", args={"name": "x"})

    # 1. Review running, chat idle: allowed, and its tool results carry no stop instruction.
    assert hn.on_pre_tool_call(**call) is None
    assert hn.on_transform_tool_result(session_id="s1", result="ok") is None
    # 2. Review finished: blocked again.
    run.request_done.set()
    assert hn.on_pre_tool_call(**call)["action"] == "block"
    assert "session is finished" in hn.on_transform_tool_result(session_id="s1", result="ok")
    # 3. Review running but the chat's own turn is running too: blocked (it's the live bot).
    run.request_done.clear()
    runner._running_agents["k"] = object()
    assert hn.on_pre_tool_call(**call)["action"] == "block"
    # 4. No gateway: blocked.
    hn._runner = None
    hn._ctx = None
    assert hn.on_pre_tool_call(**call)["action"] == "block"
print("selftest_review: OK")
