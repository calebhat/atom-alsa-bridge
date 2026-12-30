# atom-alsa-bridge

Ultra-low-latency Linux ALSA Sequencer daemon for the **PreSonus ATOM** pad controller, written in pure C (`libasound` only).

`atom-alsa-bridge` passively taps into your PreSonus ATOM via the ALSA Sequencer, streams pad hits, relative rotary encoders, and hardware button presses as **newline-delimited JSON on `stdout`**, and accepts **Native-Mode RGB pad LED**, monochrome button **CC LED**, and routing commands on **`stdin`**.

Also included: a linear-encoder Bitwig Studio controller script for the **Akai MPK225** (`bitwig-controllers/Akai/MPK225.control.js`).

## Why ALSA Sequencer Multi-Subscriber?

Unlike raw `/dev/snd/midi*` readers that grab exclusive access to a USB MIDI controller, ALSA Sequencer supports **multi-subscriber routing**:

- `atom-alsa-bridge` subscribes passively to the physical `ATOM` sequencer port without locking out your DAW or other MIDI tools.
- It automatically discovers and reconnects if the ATOM is hot-plugged.
- If an external encoder debouncing daemon (such as `ATOM-Smoother` exposing a `daw-side` port) is running, `atom-alsa-bridge` subscribes to its smoothed encoder output automatically and falls back to raw `ATOM` CC `14..17` ticks when no smoother is present.
- Optional `MODE` switching dynamically re-routes an ALSA VirMIDI port (`Virtual Raw MIDI 0-0` / `VirMIDI 0-0`) between pass-through instrument/drum mode and controller mode, restoring pass-through routing on clean shutdown.

## Requirements

- Linux with ALSA Sequencer (`libasound2-dev` on Debian/Ubuntu, `alsa-lib` on Arch Linux)
- C compiler (`gcc` or `clang`) and `make`
- Python 3 + `pytest` (optional, for examples and tests)

## Build & Install

```bash
make
sudo make install   # installs to /usr/local/bin/atom-alsa-bridge
```

Run the test suite:

```bash
make test
```

## CLI Options

```text
atom-alsa-bridge [OPTIONS]

  --client-name NAME      ALSA sequencer client name (default: atom-alsa-bridge)
  --atom-client SUBSTR    Physical ATOM client substring (default: ATOM)
  --smoother-client SUB   Optional encoder smoother client (default: ATOM-Smoother)
  --smoother-port SUB     Optional encoder smoother port (default: daw-side)
  --virmidi-client SUB    Optional VirMIDI client for MODE routing
                          (default: "Virtual Raw MIDI 0-0"; pass "" to disable)
  --virmidi-port SUB      Optional VirMIDI port (default: "VirMIDI 0-0")
  --dry-run               Run without opening ALSA sequencer (for protocol testing)
  -V, --version           Print version and exit
  -h, --help              Show help and exit
```

Closing `stdin` (EOF) or sending `SIGINT`/`SIGTERM` causes `atom-alsa-bridge` to restore any VirMIDI routing and exit cleanly with status `0`.

## Protocol Specification

### Stdout (`JSON lines`, UTF-8, line-buffered)

Every event is emitted as a single JSON object terminated by `\n`:

| Event | Example | Description |
| --- | --- | --- |
| `status` | `{"type":"status","connected":true,"smoothed":false,"atom":"24:0"}` | Emitted at startup and whenever physical `ATOM` or smoother connection state changes. |
| `pad` | `{"type":"pad","index":0,"note":36,"vel":100,"pressed":true}` | Pad `0..15` (MIDI notes `36..51`). `pressed` is `true` on Note On with `vel > 0`, `false` on Note Off / `vel == 0`. |
| `knob` | `{"type":"knob","index":0,"cc":14,"delta":1}` | Endless rotary encoder `0..3` (CC `14..17`). Signed relative `delta` (positive clockwise, negative counter-clockwise). |
| `button` | `{"type":"button","cc":26,"value":127}` | Hardware button CC on MIDI channel 0 (`127` pressed, `0` released). |

### Stdin (line-delimited plain text)

Commands are terminated by `\n` (trailing `\r` is ignored):

| Command | Arguments | Description |
| --- | --- | --- |
| `NATIVE` | `<0\|1>` | Toggle PreSonus ATOM Native Mode (sends Note `0` on MIDI channel 15 with velocity `127` or `0`). Required before RGB pad LEDs respond. |
| `LED` | `<idx 0..15> <on 0\|127> <r 0..127> <g 0..127> <b 0..127>` | Drive pad `idx` (MIDI note `36 + idx`) RGB LED in Native Mode: Ch 0 enable (`0`/`127`), Ch 1 red, Ch 2 green, Ch 3 blue. All values are clamped to `0..127`. |
| `CCLED` | `<cc 0..127> <val 0..127>` | Set a monochrome hardware button LED by sending CC `<cc>` on MIDI channel 0. |
| `MODE` | `<controller\|drums\|drum\|pass\|instrument>` | Switch optional VirMIDI routing: `drums`/`drum`/`pass`/`instrument` passes the smoother port directly to VirMIDI; any other value routes controller transport CCs through `atom-daw-transport`. |

## Quickstart Example (Python)

`examples/atom_rainbow_demo.py` shows how to spawn `atom-alsa-bridge`, parse JSON-lines events, paint a 16-pad rainbow in Native Mode, flash pressed pads white, rotate hue/brightness with Knobs 0 and 1, and toggle button LEDs:

```bash
make
python3 examples/atom_rainbow_demo.py
```

## Bitwig Studio: Akai MPK225 Controller Script

`bitwig-controllers/Akai/MPK225.control.js` is a Bitwig Studio Controller API v25 script for the **Akai MPK225** featuring strictly 1:1 linear encoder response (no acceleration curve) and context-aware Bank A mappings:

- **Bank A**: Primary instrument / remote control page, direct 8-macro VST3 fallback (`1:CUTOFF..8:AIR`), canonical Bus / Transition FX racks (`1:HPF SWEEP..8:TRIM/CUT`, plus Vocal/Bass/Drum bus roles), Whole-Kit Drum Bus & Tone (`POST_FX` EQ-5 + sends + kit level without mutating individual pad volumes), or Amp Rig layers.
- **Bank B**: Focused device remote controls.
- **Bank C**: Selected track Volume, Pan, Sends 1–4 (`WASH`, `DELAY`, `CRUNCH`, `PLATE`), `7:INST HPF` (global bus/Master Transition FX or Filter HPF), and Master Volume.
- **4-Bank Pad Deck (Channel 10, Notes `36..67`)**: Auto-routes Banks A & B (`36..51`) to playable 16-pad GM Drums on Drum tracks or in `drums` mode. Otherwise, **Bank A** splits `P1..P4` (momentary FX/stutter telemetry) and `P5..P8` (`chords`, `sections`, or `tracking` mode: Loop Rec / Undo bad take / Mark good take); **Bank B** (`44..51`) emits Hold FX telemetry; **Bank C** (`52..59`) plays 8 extended in-key chords; **Bank D** (`60..67`) emits preset/archetype quick-load telemetry.
- **Switches & Transport**: Shift (`S1`), remote page cycling (`S2A`/`S2B`), track select (`S3A`/`S3B`), preset cycle / solo & mute (`S4A`/`S4B`), plus Loop/Play/Stop/Rec/Rew/FF with Shift alternates. Optional loopback UDP config/telemetry (`127.0.0.1:58525`/`58526`) can toggle `padMode`, `chords`, `singleBankLock`, and `switchMode: "bus_fx"` (Reset FX / Solo / Mute / Cut Hold).

### Installation

Copy `bitwig-controllers/Akai/MPK225.control.js` into your Bitwig Studio `Controller Scripts` directory:

- **Linux**: `~/Bitwig Studio/Controller Scripts/Akai/MPK225.control.js`
- **macOS**: `~/Documents/Bitwig Studio/Controller Scripts/Akai/MPK225.control.js`
- **Windows**: `%USERPROFILE%\Documents\Bitwig Studio\Controller Scripts\Akai\MPK225.control.js`

Restart Bitwig Studio (or reload controllers in **Settings → Controllers**) and add **Akai → MPK225**.

## Disclaimer

This is an independent open-source project and is not affiliated with, sponsored by, or endorsed by PreSonus Audio Electronics, Inc., Akai Professional / inMusic Brands, Inc., or Bitwig GmbH. All product names and trademarks are the property of their respective owners.

## License

MIT — see [LICENSE](LICENSE).

---

## Part of the NOVA Open-Source Suite

This repository is part of the modular [**NOVA Open-Source Suite**](https://github.com/calebhat/nova-suite) — [browse all `nova-suite` repositories on GitHub](https://github.com/calebhat?tab=repositories&q=topic:nova-suite).
