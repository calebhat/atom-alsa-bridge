"""Protocol and CLI tests for atom-alsa-bridge."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
BINARY = REPO_ROOT / "atom-alsa-bridge"
EXAMPLES_DIR = REPO_ROOT / "examples"
MPK_SCRIPT = REPO_ROOT / "bitwig-controllers" / "Akai" / "MPK225.control.js"

if str(EXAMPLES_DIR) not in sys.path:
    sys.path.insert(0, str(EXAMPLES_DIR))

import atom_rainbow_demo as demo  # noqa: E402


@pytest.fixture(scope="session")
def bridge_binary() -> Path:
    """Ensure the C binary is built cleanly before running binary tests."""
    if not BINARY.is_file():
        res = subprocess.run(
            ["make"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        assert res.returncode == 0, f"make failed:\n{res.stdout}\n{res.stderr}"
    assert BINARY.is_file()
    return BINARY


def test_help_flag(bridge_binary: Path) -> None:
    res = subprocess.run(
        [str(bridge_binary), "--help"],
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert res.returncode == 0
    for token in ("--client-name", "--smoother-port", "--dry-run", "LED", "CCLED", "NATIVE", "MODE"):
        assert token in res.stdout


def test_version_flag(bridge_binary: Path) -> None:
    res = subprocess.run(
        [str(bridge_binary), "--version"],
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert res.returncode == 0
    assert res.stdout.strip().startswith("atom-alsa-bridge ")


def test_unknown_flag_exits_nonzero(bridge_binary: Path) -> None:
    res = subprocess.run(
        [str(bridge_binary), "--not-a-real-option"],
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert res.returncode != 0
    assert "unknown" in res.stderr.lower()


def test_dry_run_stdin_eof_clean_exit(bridge_binary: Path) -> None:
    res = subprocess.run(
        [str(bridge_binary), "--dry-run"],
        input="",
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert res.returncode == 0, res.stderr
    lines = [line for line in res.stdout.splitlines() if line.strip()]
    assert len(lines) == 1
    status = json.loads(lines[0])
    assert status == {
        "type": "status",
        "connected": False,
        "smoothed": False,
        "atom": "-1:-1",
    }


def test_dry_run_accepts_stdin_protocol_commands(bridge_binary: Path) -> None:
    commands = "\n".join(
        [
            "NATIVE 1",
            "LED 0 127 127 64 0",
            "LED 15 0 0 0 0",
            "LED 99 127 10 20 30",
            "CCLED 26 127",
            "MODE drums",
            "MODE controller",
            "INVALID COMMAND LINE",
            "",
        ]
    ) + "\r\n"
    res = subprocess.run(
        [str(bridge_binary), "--dry-run"],
        input=commands,
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert res.returncode == 0, res.stderr
    status = json.loads(res.stdout.splitlines()[0])
    assert status["type"] == "status"


@pytest.mark.skipif(
    not (os.path.exists("/dev/snd/seq") and os.access("/dev/snd/seq", os.R_OK | os.W_OK)),
    reason="ALSA sequencer device (/dev/snd/seq) not available in this environment",
)
def test_live_alsa_stdin_eof_clean_exit(bridge_binary: Path) -> None:
    res = subprocess.run(
        [str(bridge_binary), "--client-name", "atom-bridge-test", "--virmidi-client", ""],
        input="",
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert res.returncode == 0, res.stderr
    lines = [line for line in res.stdout.splitlines() if line.strip()]
    assert len(lines) >= 1
    status = json.loads(lines[0])
    assert status["type"] == "status"
    assert isinstance(status["connected"], bool)
    assert isinstance(status["smoothed"], bool)
    assert ":" in status["atom"]


def test_parse_event_line_all_types() -> None:
    samples = [
        '{"type":"status","connected":true,"smoothed":true,"atom":"40:0"}',
        '{"type":"pad","index":0,"note":36,"vel":100,"pressed":true}',
        '{"type":"pad","index":15,"note":51,"vel":0,"pressed":false}',
        '{"type":"knob","index":0,"cc":14,"delta":1}',
        '{"type":"knob","index":3,"cc":17,"delta":-2}',
        '{"type":"button","cc":26,"value":127}',
    ]
    parsed = [demo.parse_event_line(s) for s in samples]
    assert [p["type"] for p in parsed if p is not None] == [
        "status",
        "pad",
        "pad",
        "knob",
        "knob",
        "button",
    ]
    assert parsed[1]["index"] == 0 and parsed[1]["pressed"] is True
    assert parsed[4]["delta"] == -2
    assert demo.parse_event_line("   \n") is None


def test_parse_event_line_rejects_missing_type() -> None:
    with pytest.raises(ValueError):
        demo.parse_event_line('{"index":0}')


def test_stdin_command_formatters() -> None:
    assert demo.format_native_cmd(True) == "NATIVE 1\n"
    assert demo.format_native_cmd(False) == "NATIVE 0\n"
    assert demo.format_led_cmd(0, True, 200, -5, 64) == "LED 0 127 127 0 64\n"
    assert demo.format_led_cmd(15, False, 10, 20, 30) == "LED 15 0 10 20 30\n"
    assert demo.format_ccled_cmd(26, 200) == "CCLED 26 127\n"

    with pytest.raises(ValueError):
        demo.format_led_cmd(16, True, 127, 0, 0)
    with pytest.raises(ValueError):
        demo.format_ccled_cmd(128, 127)


def test_hsv_to_atom_rgb_bounds() -> None:
    for idx in range(16):
        r, g, b = demo.hsv_to_atom_rgb(idx / 16.0)
        assert 0 <= r <= 127
        assert 0 <= g <= 127
        assert 0 <= b <= 127


def test_mpk225_bitwig_script_present_and_clean() -> None:
    text = MPK_SCRIPT.read_text(encoding="utf-8")
    assert "loadAPI(25);" in text
    assert 'host.defineController("Akai", "MPK225 Linear"' in text
    assert "function init()" in text
    assert "function onMidi(" in text
    assert "function exit()" in text
