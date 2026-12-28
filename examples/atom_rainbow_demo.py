#!/usr/bin/env python3
"""Interactive PreSonus ATOM rainbow LED demo using atom-alsa-bridge.

Spawns the compiled `atom-alsa-bridge` binary, listens to JSON-lines pad,
knob, and button events on stdout, and drives Native-Mode RGB pad LEDs on
stdin:
  - Paints a 16-pad rainbow across pads 0..15 as soon as the ATOM connects.
  - Flashing any pad white while held, then restoring its rainbow color.
  - Knob 0 rotates the rainbow hue offset; Knob 1 adjusts brightness.
  - Pressing hardware buttons toggles their monochrome CC LED state.
"""

from __future__ import annotations

import argparse
import colorsys
import json
import shutil
import signal
import subprocess
import sys
from pathlib import Path
from typing import Any


def clamp_midi(value: int) -> int:
    """Clamp an integer to the 7-bit MIDI range [0, 127]."""
    return max(0, min(127, int(value)))


def hsv_to_atom_rgb(hue: float, saturation: float = 1.0, brightness: float = 0.85) -> tuple[int, int, int]:
    """Convert normalized HSV floats (0..1) to ATOM Native-Mode 7-bit RGB (0..127)."""
    r, g, b = colorsys.hsv_to_rgb(hue % 1.0, max(0.0, min(1.0, saturation)), max(0.0, min(1.0, brightness)))
    return (
        clamp_midi(round(r * 127)),
        clamp_midi(round(g * 127)),
        clamp_midi(round(b * 127)),
    )


def format_native_cmd(enabled: bool) -> str:
    """Format a Native-Mode enable/disable stdin command."""
    return f"NATIVE {1 if enabled else 0}\n"


def format_led_cmd(index: int, on: bool, r: int, g: int, b: int) -> str:
    """Format a pad RGB LED stdin command for pad index 0..15."""
    if not 0 <= index <= 15:
        raise ValueError(f"pad index must be in 0..15, got {index}")
    return f"LED {index} {127 if on else 0} {clamp_midi(r)} {clamp_midi(g)} {clamp_midi(b)}\n"


def format_ccled_cmd(cc: int, value: int) -> str:
    """Format a hardware button CC LED stdin command."""
    if not 0 <= cc <= 127:
        raise ValueError(f"cc must be in 0..127, got {cc}")
    return f"CCLED {cc} {clamp_midi(value)}\n"


def parse_event_line(line: str) -> dict[str, Any] | None:
    """Parse one JSON-lines event emitted by atom-alsa-bridge."""
    stripped = line.strip()
    if not stripped:
        return None
    data = json.loads(stripped)
    if not isinstance(data, dict) or "type" not in data:
        raise ValueError(f"unexpected event payload: {data!r}")
    return data


def resolve_bridge_binary(explicit: str | None) -> str:
    """Locate the atom-alsa-bridge executable."""
    if explicit:
        return explicit
    repo_candidate = Path(__file__).resolve().parent.parent / "atom-alsa-bridge"
    if repo_candidate.is_file():
        return str(repo_candidate)
    on_path = shutil.which("atom-alsa-bridge")
    if on_path:
        return on_path
    raise FileNotFoundError(
        "Could not find 'atom-alsa-bridge'. Build it with `make` or pass --bridge /path/to/atom-alsa-bridge."
    )


class AtomRainbowDemo:
    def __init__(self, proc: subprocess.Popen[str]) -> None:
        self.proc = proc
        self.hue_offset = 0.0
        self.brightness = 0.85
        self.connected = False
        self.button_led_state: dict[int, bool] = {}

    def send(self, command: str) -> None:
        if self.proc.stdin is None or self.proc.stdin.closed:
            return
        self.proc.stdin.write(command)
        self.proc.stdin.flush()

    def pad_color(self, index: int) -> tuple[int, int, int]:
        return hsv_to_atom_rgb((index / 16.0) + self.hue_offset, 1.0, self.brightness)

    def paint_rainbow(self) -> None:
        for idx in range(16):
            r, g, b = self.pad_color(idx)
            self.send(format_led_cmd(idx, True, r, g, b))

    def shutdown_leds(self) -> None:
        if not self.connected:
            return
        for idx in range(16):
            self.send(format_led_cmd(idx, False, 0, 0, 0))
        self.send(format_native_cmd(False))

    def handle_event(self, event: dict[str, Any]) -> None:
        ev_type = event.get("type")
        if ev_type == "status":
            self.connected = bool(event.get("connected"))
            print(
                f"[status] connected={self.connected} smoothed={event.get('smoothed')} atom={event.get('atom')}",
                flush=True,
            )
            if self.connected:
                self.send(format_native_cmd(True))
                self.paint_rainbow()
        elif ev_type == "pad":
            idx = int(event["index"])
            pressed = bool(event["pressed"])
            vel = int(event["vel"])
            print(f"[pad] index={idx:2d} note={event['note']} vel={vel:3d} pressed={pressed}", flush=True)
            if self.connected and 0 <= idx <= 15:
                if pressed:
                    self.send(format_led_cmd(idx, True, 127, 127, 127))
                else:
                    r, g, b = self.pad_color(idx)
                    self.send(format_led_cmd(idx, True, r, g, b))
        elif ev_type == "knob":
            idx = int(event["index"])
            delta = int(event["delta"])
            print(f"[knob] index={idx} cc={event['cc']} delta={delta:+d}", flush=True)
            if idx == 0:
                self.hue_offset = (self.hue_offset + delta * 0.02) % 1.0
                if self.connected:
                    self.paint_rainbow()
            elif idx == 1:
                self.brightness = max(0.1, min(1.0, self.brightness + delta * 0.05))
                if self.connected:
                    self.paint_rainbow()
        elif ev_type == "button":
            cc = int(event["cc"])
            val = int(event["value"])
            print(f"[button] cc={cc} value={val}", flush=True)
            if self.connected and val > 0:
                next_state = not self.button_led_state.get(cc, False)
                self.button_led_state[cc] = next_state
                self.send(format_ccled_cmd(cc, 127 if next_state else 0))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="PreSonus ATOM rainbow LED demo via atom-alsa-bridge")
    parser.add_argument("--bridge", help="Path to atom-alsa-bridge binary")
    parser.add_argument("--client-name", default="atom-rainbow-demo", help="ALSA sequencer client name")
    args = parser.parse_args(argv)

    bridge_path = resolve_bridge_binary(args.bridge)
    cmd = [bridge_path, "--client-name", args.client_name]

    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=sys.stderr,
        text=True,
        bufsize=1,
    )
    demo = AtomRainbowDemo(proc)
    stop_requested = False

    def _on_signal(_signum: int, _frame: Any) -> None:
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGINT, _on_signal)
    signal.signal(signal.SIGTERM, _on_signal)

    try:
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            if stop_requested:
                break
            try:
                event = parse_event_line(raw_line)
            except (json.JSONDecodeError, ValueError) as exc:
                print(f"[warn] skipping malformed line: {exc}", file=sys.stderr)
                continue
            if event is not None:
                demo.handle_event(event)
    except KeyboardInterrupt:
        pass
    finally:
        demo.shutdown_leds()
        if proc.stdin and not proc.stdin.closed:
            proc.stdin.close()
        try:
            proc.wait(timeout=2.0)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(timeout=2.0)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
