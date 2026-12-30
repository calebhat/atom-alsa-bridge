loadAPI(25);

host.defineController("Akai", "MPK225 Linear", "2.0", "8c4a1d72-9b3e-4f10-a6c5-2e7d0b914f83", "atom-alsa-bridge");
host.defineSysexIdentityReply("f0 7e ?? 06 02 47 23 00 19 00 ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? ?? F7");
host.defineMidiPorts(1, 1);
host.addDeviceNameBasedDiscoveryPair(["MPK225 Port A"], ["MPK225 Port A"]);
host.addDeviceNameBasedDiscoveryPair(["Akai MPK225 MIDI 1"], ["Akai MPK225 MIDI 1"]);

var CC = {
	LOOP : 114,
	REW  : 115,
	FF   : 116,
	STOP : 117,
	PLAY : 118,
	REC  : 119,

	K1 : 50,
	K2 : 51,
	K3 : 52,
	K4 : 53,
	K5 : 54,
	K6 : 55,
	K7 : 56,
	K8 : 57,

	S1A : 28,
	S2A : 29,
	S3A : 30,
	S4A : 31,

	S1B : 75,
	S2B : 76,
	S3B : 77,
	S4B : 78,

	S1C : 106,
	S2C : 107,
	S3C : 108,
	S4C : 109
};

var STATUS = {
	ControllerBankA : 177,
	ControllerBankB : 178,
	ControllerBankC : 179
};

// Responsive 1:1 linear hardware encoder resolution (zero acceleration curve).
var KNOB_RESOLUTION = 64;

var SYNTH_MACRO_LABELS = [
	"1:CUTOFF",
	"2:GRIT",
	"3:ATTACK",
	"4:DECAY",
	"5:WIDTH",
	"6:SPACE",
	"7:PUMP",
	"8:AIR"
];

var TRANSITION_FX_LABELS = [
	"1:HPF SWEEP",
	"2:LPF DIVE",
	"3:WASH THROW",
	"4:STUTTER",
	"5:TAPE/GLITCH",
	"6:WIDTH/MONO",
	"7:PUMP",
	"8:TRIM/CUT"
];

var VOCAL_BUS_FX_LABELS = [
	"1:PHONE HPF",
	"2:AIR / SILK",
	"3:WARM GRIT",
	"4:DOUBLER",
	"5:DELAY THROW",
	"6:SHIMMER HALL",
	"7:HARMONY",
	"8:TRACK VOL"
];

var BASS_BUS_FX_LABELS = [
	"1:HPF BUILD",
	"2:LPF WARMTH",
	"3:SUB WEIGHT",
	"4:GROWL / GRIT",
	"5:MONO SUB",
	"6:TOP WIDTH",
	"7:KICK PUMP",
	"8:TRACK VOL"
];

var DRUM_BUS_FX_LABELS = [
	"1:HPF BUILD",
	"2:LPF MUFFLE",
	"3:PUNCH / GLUE",
	"4:CRUSH / GRIT",
	"5:ROOM / WASH",
	"6:SNARE ECHO",
	"7:HAT AIR",
	"8:TRACK VOL"
];

var BUS_FX_REST_BY_ROLE = {
	transition : [0, 1, 0, 0, 0, 0, 0, 1],
	vocals     : [0, 0, 0, 0, 0, 0, 0, 1],
	bass       : [0, 1, 0, 0, 0, 0, 0, 1],
	drums      : [0, 1, 0, 0, 0, 0, 0, 1]
};

var DRUM_BUS_LABELS = [
	"1:LOW PUNCH",
	"2:LOW-MID CLEAN",
	"3:SNAP / ATTACK",
	"4:HAT AIR",
	"5:WASH SEND",
	"6:DELAY SEND",
	"7:CRUNCH SEND",
	"8:KIT LEVEL"
];

var AMP_RIG_LABELS = [
	"1:LOW CUT",
	"2:AMP DRIVE",
	"3:MID BODY",
	"4:PRESENCE",
	"5:CHORUS / WIDTH",
	"6:SPACE / REVERB",
	"7:CAB AIR",
	"8:RIG LEVEL"
];

var BANK_C_LABELS = [
	"1:TRACK VOL",
	"2:PAN",
	"3:SEND 1 WASH",
	"4:SEND 2 DELAY",
	"5:SEND 3 CRUNCH",
	"6:SEND 4 PLATE",
	"7:INST HPF",
	"8:MASTER VOL"
];

var isShift = false;
var isPlay = false;
var singleBankLock = false;
var switchMode = "default"; // "default" (Shift/Page/Track/Preset) | "bus_fx" (Reset/Solo/Mute/Cut Hold)
var lastWrongBankPopupMs = 0;
var lastWrongBankSent = "";
var activeCutHoldTarget = null;
var lastSwitchPressMs = {};
var s1HoldToken = 0;
var s1HeldFiredAll = false;
var s1LastTapMs = 0;

var transport = null;
var application = null;
var masterTrack = null;
var cursorTrack = null;
var globalBusTrackBank = null;
var globalBusEntries = [];
var masterFilterEntries = [];
var primaryDevice = null;
var primaryRemoteControls = null;
var selectedDevice = null;
var selectedRemoteControls = null;

var postFxSlot = null;
var postFxEq = null;
var layerBank = null;
var rigDev0 = null;
var rigDev1 = null;
var rigDev2 = null;

var primaryDirectIdSet = {};
var postFxEqDirectIdSet = {};
var rigDev0DirectIdSet = {};
var rigDev1DirectIdSet = {};
var rigDev2DirectIdSet = {};

var primaryDirectDisplay = {};
var postFxEqDirectDisplay = {};
var rigDev0DirectDisplay = {};
var rigDev1DirectDisplay = {};
var rigDev2DirectDisplay = {};

var postFxEqType1Display = "";
var lastTrackName = "";
var pendingPopupToken = 0;

var pendingKnobPopupToken = 0;
var lastKnobPopupMs = 0;
var lastKnobPopupKey = "";

// Optional loopback UDP telemetry & live config ports for companion daemons.
var TELEMETRY_UDP_HOST = "127.0.0.1";
var TELEMETRY_UDP_PORT = 58525;
var CONFIG_UDP_PORT = 58526;

var MPK225Pads = null;
var mpkPadMode = "chords"; // "chords" | "sections" | "drums" | "tracking"
// Default Dm in-key producer chords (Dm9 / Am7 / Bbmaj7 / Cadd9); updated live via UDP config.
var mpkChords = [
	[50, 57, 62, 65, 69],
	[45, 52, 57, 60, 64],
	[46, 53, 58, 62, 65],
	[48, 55, 60, 64, 67]
];
var mpkExtraChords = [
	[52, 55, 58, 62],
	[55, 58, 62, 65],
	[57, 60, 64, 67],
	[53, 57, 62, 65],
	[57, 61, 64, 67],
	[51, 55, 58, 62],
	[53, 58, 62, 65],
	[50, 53, 57, 62, 64]
];
var activeChordNotesByPad = {};
var activeFxPadRoutes = {};

function toIdSet(ids) {
	var set = {};
	if (ids) {
		for (var i = 0; i < ids.length; i++) {
			set[String(ids[i])] = true;
		}
	}
	return set;
}

function safeGet(valObj, fallback) {
	try {
		if (valObj) {
			var v = valObj.get();
			if (v !== undefined && v !== null) {
				return String(v);
			}
		}
	} catch (e) {
	}
	return fallback || "";
}

function decodeRelativeDelta(data2) {
	if (data2 === 0 || data2 === 64) {
		return 0;
	}
	return data2 > 64 ? data2 - 128 : data2;
}

function countMappedRemoteControls(page) {
	var count = 0;
	for (var i = 0; i < 8; i++) {
		if (page.getParameter(i).exists().get()) {
			count++;
		}
	}
	return count;
}

// Optional lowercase name substrings for synths that expose standardized 8-macro layouts
// even when their parameter IDs are not mapped to CONTENTS/PID30..PID37.
var DIRECT_MACRO_SYNTH_NAMES = [];

function hasDirectSynthMacros() {
	return Boolean(primaryDirectIdSet["CONTENTS/PID30"] && primaryDirectIdSet["CONTENTS/PID37"]);
}

function detectBusFxRole(nameStr, pageNameStr) {
	var nm = String(nameStr || "").toLowerCase();
	var pn = String(pageNameStr || "").toLowerCase();
	var both = nm + " " + pn;
	if (both.indexOf("bus fx - vocals") >= 0 || both.indexOf("bus fx - vocal") >= 0) {
		return "vocals";
	}
	if (both.indexOf("bus fx - bass") >= 0) {
		return "bass";
	}
	if (both.indexOf("bus fx - drums") >= 0 || both.indexOf("bus fx - drum") >= 0) {
		return "drums";
	}
	if (both.indexOf("transition fx") >= 0) {
		return "transition";
	}
	return "";
}

function busFxLabelsForRole(role) {
	if (role === "vocals") return VOCAL_BUS_FX_LABELS;
	if (role === "bass") return BASS_BUS_FX_LABELS;
	if (role === "drums") return DRUM_BUS_FX_LABELS;
	return TRANSITION_FX_LABELS;
}

function primaryBusFxRole() {
	return detectBusFxRole(primaryDevice.name().get(), primaryRemoteControls.getName().get());
}

function isTransitionFxDevice() {
	return primaryBusFxRole() !== "";
}

function isDirectMacroSynth() {
	if (hasDirectSynthMacros() || isTransitionFxDevice()) {
		return true;
	}
	var nm = String(primaryDevice.name().get() || "").toLowerCase();
	for (var i = 0; i < DIRECT_MACRO_SYNTH_NAMES.length; i++) {
		if (DIRECT_MACRO_SYNTH_NAMES[i] && nm.indexOf(DIRECT_MACRO_SYNTH_NAMES[i]) >= 0) {
			return true;
		}
	}
	return false;
}

function isCustomRemotePageActive(page) {
	var pc = page.pageCount().get();
	if (pc <= 0) {
		return false;
	}
	var pName = String(page.getName().get() || "").trim();
	return pName !== "" && pName !== "Default" && countMappedRemoteControls(page) >= 6;
}

function isAmpRigMode() {
	if (!primaryDevice.hasLayers().get()) {
		return false;
	}
	if (isCustomRemotePageActive(primaryRemoteControls)) {
		return false;
	}
	var dev0Name = String(rigDev0.name().get() || "").toLowerCase();
	return rigDev0.exists().get() && (dev0Name === "amp" || Boolean(rigDev0DirectIdSet["CONTENTS/DRIVE"]));
}

function getDrumLowGainParamId() {
	var disp = String(postFxEqType1Display || "").toLowerCase();
	// When Band 1 is HPF / High-pass / Low-cut, GAIN2 is the Low Punch band.
	if (disp.indexOf("high") >= 0 || disp.indexOf("hp") >= 0 || disp.indexOf("low-cut") >= 0 || disp.indexOf("cut") >= 0) {
		return "CONTENTS/GAIN2";
	}
	if (disp.indexOf("shelf") >= 0 || disp.indexOf("bell") >= 0) {
		return "CONTENTS/GAIN1";
	}
	return postFxEqDirectIdSet["CONTENTS/GAIN2"] ? "CONTENTS/GAIN2" : "CONTENTS/GAIN1";
}

function hasPostFxEq() {
	if (!postFxEq.exists().get()) {
		return false;
	}
	var nm = String(postFxEq.name().get() || "").toLowerCase();
	return nm.indexOf("eq-5") >= 0 || Boolean(postFxEqDirectIdSet["CONTENTS/GAIN5"]);
}

function describeActiveMode() {
	var trName = String(cursorTrack.name().get() || "Track");
	var devName = String(primaryDevice.name().get() || "");
	var bRole = primaryBusFxRole();
	if (bRole === "vocals") {
		return "MPK225 -> " + trName + ": Vocal Bus FX (1:PHONE HPF..7:HARMONY | 8:TRACK VOL)";
	}
	if (bRole === "bass") {
		return "MPK225 -> " + trName + ": Bass Bus FX (1:HPF BUILD..7:KICK PUMP | 8:TRACK VOL)";
	}
	if (bRole === "drums") {
		return "MPK225 -> " + trName + ": Drum Bus FX (1:HPF BUILD..7:HAT AIR | 8:TRACK VOL)";
	}
	if (bRole === "transition") {
		return "MPK225 -> " + trName + ": Transition FX (1:HPF SWEEP..8:TRIM/CUT)";
	}
	if (isDirectMacroSynth()) {
		return "MPK225 -> " + trName + ": " + (devName || "Synth") + " (1:CUTOFF..8:AIR)";
	}
	if (primaryDevice.hasDrumPads().get() && !isCustomRemotePageActive(primaryRemoteControls)) {
		return "MPK225 -> " + trName + ": Drum Bus (1:LOW PUNCH..4:HAT AIR | 5:WASH..8:KIT LEVEL)";
	}
	if (isAmpRigMode()) {
		return "MPK225 -> " + trName + ": Amp Rig (1:LOW CUT..4:PRESENCE | 5:CHORUS..8:RIG LEVEL)";
	}
	if (primaryRemoteControls.pageCount().get() > 0) {
		var pName = String(primaryRemoteControls.getName().get() || "Perform");
		return "MPK225 -> " + trName + ": " + devName + " [" + pName + "]";
	}
	return "MPK225 -> " + trName + ": " + (devName || "Track Mixer");
}

function scheduleModePopup() {
	pendingPopupToken++;
	var token = pendingPopupToken;
	host.scheduleTask(function() {
		if (token !== pendingPopupToken) {
			return;
		}
		var msg = describeActiveMode();
		if (msg && msg !== "") {
			host.showPopupNotification(msg);
		}
	}, 90);
}

function showKnobPopupDebounced(prefix, label, valueGetter) {
	if (!label || label === "") {
		return;
	}
	var key = prefix + "|" + label;
	var now = Date.now();
	if (key !== lastKnobPopupKey || (now - lastKnobPopupMs) >= 120) {
		lastKnobPopupKey = key;
		lastKnobPopupMs = now;
		var immediateVal = valueGetter ? String(valueGetter() || "").trim() : "";
		var immediateMsg = prefix + " -> " + label + (immediateVal !== "" ? " (" + immediateVal + ")" : "");
		host.showPopupNotification(immediateMsg);
	}
	pendingKnobPopupToken++;
	var token = pendingKnobPopupToken;
	host.scheduleTask(function() {
		if (token !== pendingKnobPopupToken) {
			return;
		}
		lastKnobPopupKey = key;
		lastKnobPopupMs = Date.now();
		var settledVal = valueGetter ? String(valueGetter() || "").trim() : "";
		var settledMsg = prefix + " -> " + label + (settledVal !== "" ? " (" + settledVal + ")" : "");
		host.showPopupNotification(settledMsg);
	}, 65);
}

function stringToSignedBytes(str) {
	var out = [];
	for (var i = 0; i < str.length; i++) {
		var c = str.charCodeAt(i) & 0xFF;
		out.push(c > 127 ? c - 256 : c);
	}
	return out;
}

function signedBytesToString(bytes) {
	var out = "";
	for (var i = 0; i < bytes.length; i++) {
		var b = bytes[i];
		out += String.fromCharCode(b < 0 ? b + 256 : b);
	}
	return out;
}

function sendTelemetry(payload) {
	try {
		host.sendDatagramPacket(TELEMETRY_UDP_HOST, TELEMETRY_UDP_PORT, stringToSignedBytes(JSON.stringify(payload)));
	} catch (e) {
	}
}

function pushLiveKnobTelemetry(knobIdx, valFloat, displayStr, kindStr) {
	if (typeof valFloat !== "number" || isNaN(valFloat)) {
		return;
	}
	var v = Math.max(0.0, Math.min(1.0, valFloat));
	sendTelemetry({
		event: "knob",
		index: knobIdx,
		value: Math.round(v * 10000) / 10000,
		display: String(displayStr || "").trim(),
		kind: kindStr || ""
	});
}

function releaseChordPadNotes(padIdx) {
	var notes = activeChordNotesByPad[padIdx];
	if (notes && notes.length && MPK225Pads) {
		for (var i = 0; i < notes.length; i++) {
			MPK225Pads.sendRawMidiEvent(0x80, notes[i], 0);
		}
	}
	delete activeChordNotesByPad[padIdx];
}

function releaseAllChordPads() {
	for (var k in activeChordNotesByPad) {
		if (activeChordNotesByPad.hasOwnProperty(k)) {
			releaseChordPadNotes(k);
		}
	}
}

function playChordNotes(padKey, notes, vel) {
	releaseChordPadNotes(padKey);
	if (!MPK225Pads || !notes || !notes.length) {
		return;
	}
	var v = Math.max(24, Math.min(127, Number(vel) || 96));
	var held = [];
	for (var i = 0; i < notes.length; i++) {
		var n = Math.max(0, Math.min(127, Number(notes[i]) | 0));
		MPK225Pads.sendRawMidiEvent(0x90, n, v);
		held.push(n);
	}
	activeChordNotesByPad[padKey] = held;
}

function turnDrumKnob(knobIdx, delta) {
	// Whole-Kit Drum Bus & Tone Mode (zero individual drum-pad cell volume mutations):
	// K1 1:LOW PUNCH | K2 2:LOW-MID CLEAN | K3 3:SNAP / ATTACK | K4 4:HAT AIR
	// K5 5:WASH SEND | K6 6:DELAY SEND    | K7 7:CRUNCH SEND   | K8 8:KIT LEVEL
	var trName = safeGet(cursorTrack.name(), "Drums");
	var prefix = "MPK225 " + trName;
	var lbl = DRUM_BUS_LABELS[knobIdx] || ("K" + (knobIdx + 1));

	switch (knobIdx) {
		case 0: // 1:LOW PUNCH (POST_FX EQ-5 Low band gain)
			if (hasPostFxEq()) {
				var lowId = getDrumLowGainParamId();
				if (postFxEqDirectIdSet[lowId]) {
					postFxEq.incDirectParameterValueNormalized(lowId, delta, KNOB_RESOLUTION);
					showKnobPopupDebounced(prefix, lbl, function() { return postFxEqDirectDisplay[lowId] || ""; });
					return;
				}
			}
			if (primaryRemoteControls.getParameter(0).exists().get()) {
				primaryRemoteControls.getParameter(0).inc(delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(primaryRemoteControls.getParameter(0).displayedValue(), ""); });
			return;
		case 1: // 2:LOW-MID CLEAN (POST_FX EQ-5 Band 3 gain)
			if (hasPostFxEq() && postFxEqDirectIdSet["CONTENTS/GAIN3"]) {
				postFxEq.incDirectParameterValueNormalized("CONTENTS/GAIN3", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return postFxEqDirectDisplay["CONTENTS/GAIN3"] || ""; });
				return;
			}
			if (primaryRemoteControls.getParameter(1).exists().get()) {
				primaryRemoteControls.getParameter(1).inc(delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(primaryRemoteControls.getParameter(1).displayedValue(), ""); });
			return;
		case 2: // 3:SNAP / ATTACK (POST_FX EQ-5 Band 4 gain)
			if (hasPostFxEq() && postFxEqDirectIdSet["CONTENTS/GAIN4"]) {
				postFxEq.incDirectParameterValueNormalized("CONTENTS/GAIN4", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return postFxEqDirectDisplay["CONTENTS/GAIN4"] || ""; });
				return;
			}
			if (primaryRemoteControls.getParameter(2).exists().get()) {
				primaryRemoteControls.getParameter(2).inc(delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(primaryRemoteControls.getParameter(2).displayedValue(), ""); });
			return;
		case 3: // 4:HAT AIR (POST_FX EQ-5 Band 5 high-shelf gain)
			if (hasPostFxEq() && postFxEqDirectIdSet["CONTENTS/GAIN5"]) {
				postFxEq.incDirectParameterValueNormalized("CONTENTS/GAIN5", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return postFxEqDirectDisplay["CONTENTS/GAIN5"] || ""; });
				return;
			}
			if (primaryRemoteControls.getParameter(3).exists().get()) {
				primaryRemoteControls.getParameter(3).inc(delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(primaryRemoteControls.getParameter(3).displayedValue(), ""); });
			return;
		case 4: // 5:WASH SEND (Send 0)
			cursorTrack.getSend(0).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(0).displayedValue(), ""); });
			return;
		case 5: // 6:DELAY SEND (Send 1)
			cursorTrack.getSend(1).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(1).displayedValue(), ""); });
			return;
		case 6: // 7:CRUNCH SEND (Send 2)
			cursorTrack.getSend(2).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(2).displayedValue(), ""); });
			return;
		case 7: // 8:KIT LEVEL (MASTER_VOLUME fallback track volume)
			if (primaryDirectIdSet["CONTENTS/MASTER_VOLUME"]) {
				primaryDevice.incDirectParameterValueNormalized("CONTENTS/MASTER_VOLUME", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return primaryDirectDisplay["CONTENTS/MASTER_VOLUME"] || ""; });
			} else {
				cursorTrack.volume().inc(delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.volume().displayedValue(), ""); });
			}
			return;
	}
}

function turnAmpRigKnob(knobIdx, delta) {
	var trName = safeGet(cursorTrack.name(), "Amp Rig");
	var prefix = "MPK225 " + trName;
	var lbl = AMP_RIG_LABELS[knobIdx] || ("K" + (knobIdx + 1));
	var dev1Name = String(rigDev1.name().get() || "").toLowerCase();
	var dev2Name = String(rigDev2.name().get() || "").toLowerCase();

	switch (knobIdx) {
		case 0: // 1:LOW CUT
			if (rigDev0DirectIdSet["CONTENTS/PRE_HP_FREQ"]) {
				rigDev0.incDirectParameterValueNormalized("CONTENTS/PRE_HP_FREQ", delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/PRE_HP_FREQ"] || ""; });
			return;
		case 1: // 2:AMP DRIVE
			if (rigDev0DirectIdSet["CONTENTS/DRIVE"]) {
				rigDev0.incDirectParameterValueNormalized("CONTENTS/DRIVE", delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/DRIVE"] || ""; });
			return;
		case 2: // 3:MID BODY
			if (rigDev0DirectIdSet["CONTENTS/PRE_MID_GAIN"]) {
				rigDev0.incDirectParameterValueNormalized("CONTENTS/PRE_MID_GAIN", delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/PRE_MID_GAIN"] || ""; });
			return;
		case 3: // 4:PRESENCE
			if (rigDev0DirectIdSet["CONTENTS/POST_MID_GAIN"]) {
				rigDev0.incDirectParameterValueNormalized("CONTENTS/POST_MID_GAIN", delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/POST_MID_GAIN"] || ""; });
			return;
		case 4: // 5:CHORUS / WIDTH
			if (rigDev1.exists().get() && dev1Name.indexOf("chorus") >= 0 && rigDev1DirectIdSet["CONTENTS/MIX"]) {
				rigDev1.incDirectParameterValueNormalized("CONTENTS/MIX", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return rigDev1DirectDisplay["CONTENTS/MIX"] || ""; });
			} else if (rigDev1.exists().get() && dev1Name.indexOf("tool") >= 0 && rigDev1DirectIdSet["CONTENTS/WIDTH"]) {
				rigDev1.incDirectParameterValueNormalized("CONTENTS/WIDTH", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return rigDev1DirectDisplay["CONTENTS/WIDTH"] || ""; });
			} else {
				if (rigDev0DirectIdSet["CONTENTS/CAB_WIDTH"]) {
					rigDev0.incDirectParameterValueNormalized("CONTENTS/CAB_WIDTH", delta, KNOB_RESOLUTION);
				}
				showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/CAB_WIDTH"] || ""; });
			}
			return;
		case 5: // 6:SPACE / REVERB
			if (rigDev2.exists().get() && dev2Name.indexOf("reverb") >= 0 && rigDev2DirectIdSet["CONTENTS/MIX"]) {
				rigDev2.incDirectParameterValueNormalized("CONTENTS/MIX", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return rigDev2DirectDisplay["CONTENTS/MIX"] || ""; });
			} else {
				if (rigDev0DirectIdSet["CONTENTS/CAB_REFLECTION"]) {
					rigDev0.incDirectParameterValueNormalized("CONTENTS/CAB_REFLECTION", delta, KNOB_RESOLUTION);
				}
				showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/CAB_REFLECTION"] || ""; });
			}
			return;
		case 6: // 7:CAB AIR
			if (rigDev0DirectIdSet["CONTENTS/POST_LP_FREQ"]) {
				rigDev0.incDirectParameterValueNormalized("CONTENTS/POST_LP_FREQ", delta, KNOB_RESOLUTION);
			}
			showKnobPopupDebounced(prefix, lbl, function() { return rigDev0DirectDisplay["CONTENTS/POST_LP_FREQ"] || ""; });
			return;
		case 7: // 8:RIG LEVEL
			if (primaryDirectIdSet["CONTENTS/GAIN"]) {
				primaryDevice.incDirectParameterValueNormalized("CONTENTS/GAIN", delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return primaryDirectDisplay["CONTENTS/GAIN"] || ""; });
			} else if (primaryRemoteControls.getParameter(0).exists().get()) {
				primaryRemoteControls.getParameter(0).inc(delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return safeGet(primaryRemoteControls.getParameter(0).displayedValue(), ""); });
			} else {
				cursorTrack.volume().inc(delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.volume().displayedValue(), ""); });
			}
			return;
	}
}

function slotBusFxRole(slot) {
	if (!slot || !slot.device || !slot.device.exists().get()) {
		return "";
	}
	var dn = safeGet(slot.device.name(), "");
	var pn = (slot.rc && slot.rc.pageCount().get() > 0) ? safeGet(slot.rc.getName(), "") : "";
	return detectBusFxRole(dn, pn);
}

function isSlotTransitionFx(slot) {
	return slotBusFxRole(slot) !== "";
}

function findSelectedBusTransitionSlot() {
	var selName = String(safeGet(cursorTrack.name(), "")).toLowerCase().trim();
	if (selName === "") {
		return null;
	}
	for (var i = 0; i < globalBusEntries.length; i++) {
		var entry = globalBusEntries[i];
		if (!entry.track.exists().get()) {
			continue;
		}
		if (String(safeGet(entry.track.name(), "")).toLowerCase().trim() === selName) {
			for (var j = 0; j < entry.slots.length; j++) {
				if (isSlotTransitionFx(entry.slots[j])) {
					return entry.slots[j];
				}
			}
		}
	}
	return null;
}

function turnPrimaryInstrumentKnob(knobIdx, delta) {
	var trName = safeGet(cursorTrack.name(), "Track");
	var prefix = "MPK225 " + trName;

	// 0. If selected bus has a Transition / Bus FX rack in a later slot, control it directly.
	if (!isTransitionFxDevice()) {
		var busSlot = findSelectedBusTransitionSlot();
		if (busSlot) {
			var bRoleSlot = slotBusFxRole(busSlot);
			var bLabels = busFxLabelsForRole(bRoleSlot);
			if (busSlot.rc && busSlot.rc.pageCount().get() > 0 && busSlot.rc.getParameter(knobIdx).exists().get()) {
				var bParam = busSlot.rc.getParameter(knobIdx);
				bParam.inc(delta, KNOB_RESOLUTION);
				host.scheduleTask(function() {
					pushLiveKnobTelemetry(knobIdx, bParam.value().get(), safeGet(bParam.displayedValue(), ""), "bus_fx");
				}, 12);
				showKnobPopupDebounced(prefix, bLabels[knobIdx], function() {
					return safeGet(bParam.displayedValue(), "");
				});
				return;
			}
			var bpid = "CONTENTS/PID" + (30 + knobIdx);
			if (busSlot.directIdSet && busSlot.directIdSet[bpid]) {
				busSlot.device.incDirectParameterValueNormalized(bpid, delta, KNOB_RESOLUTION);
				showKnobPopupDebounced(prefix, bLabels[knobIdx], function() {
					return busSlot.directDisplay[bpid] || "";
				});
				return;
			}
		}
	}

	// 1. Standard Remote Control Page (Polymer, Poly Grid, Sampler, mapped VST macros, etc.)
	if (primaryRemoteControls.pageCount().get() > 0 && primaryRemoteControls.getParameter(knobIdx).exists().get()) {
		if ((!primaryDevice.hasDrumPads().get() && !isAmpRigMode()) || isCustomRemotePageActive(primaryRemoteControls)) {
			var rcP = primaryRemoteControls.getParameter(knobIdx);
			rcP.inc(delta, KNOB_RESOLUTION);
			var pRole = primaryBusFxRole();
			var rcLabel = pRole
				? busFxLabelsForRole(pRole)[knobIdx]
				: (isDirectMacroSynth()
					? SYNTH_MACRO_LABELS[knobIdx]
					: ((knobIdx + 1) + ":" + (safeGet(rcP.name(), "Macro " + (knobIdx + 1)))));
			showKnobPopupDebounced(prefix, rcLabel, function() { return safeGet(rcP.displayedValue(), ""); });
			return;
		}
	}

	// 2. Zero-setup direct 8-macro VST3 fallback (CONTENTS/PID30..PID37)
	if (hasDirectSynthMacros()) {
		var pid = "CONTENTS/PID" + (30 + knobIdx);
		if (primaryDirectIdSet[pid]) {
			primaryDevice.incDirectParameterValueNormalized(pid, delta, KNOB_RESOLUTION);
			var pRole2 = primaryBusFxRole();
			var directLbl = pRole2 ? busFxLabelsForRole(pRole2)[knobIdx] : SYNTH_MACRO_LABELS[knobIdx];
			showKnobPopupDebounced(prefix, directLbl, function() { return primaryDirectDisplay[pid] || ""; });
			return;
		}
	}

	// 3. Standardized 8-knob Whole-Kit Drum Bus & Tone mode
	if (primaryDevice.hasDrumPads().get()) {
		turnDrumKnob(knobIdx, delta);
		return;
	}

	// 4. Standardized 8-knob Live Guitar / Live Bass Amp Rig mode
	if (isAmpRigMode()) {
		turnAmpRigKnob(knobIdx, delta);
		return;
	}

	// 5. Generic fallback for any other device without a custom Remote Controls page
	if (primaryRemoteControls.getParameter(knobIdx).exists().get()) {
		var genP = primaryRemoteControls.getParameter(knobIdx);
		genP.inc(delta, KNOB_RESOLUTION);
		var genLbl = (knobIdx + 1) + ":" + safeGet(genP.name(), "Macro " + (knobIdx + 1));
		showKnobPopupDebounced(prefix, genLbl, function() { return safeGet(genP.displayedValue(), ""); });
		return;
	}

	// 6. Empty track fallback (0 devices) — expose Track Vol / Pan / Sends / Inst HPF / Master Vol.
	turnBankCKnob(knobIdx, delta);
}

function findGlobalHpfTarget() {
	var i, j, entry, devSlot;
	// 1. Prefer Instrumental Bus / Music Bus Transition FX (PID30) or Filter (CUTOFF).
	for (i = 0; i < globalBusEntries.length; i++) {
		entry = globalBusEntries[i];
		if (!entry.track.exists().get()) {
			continue;
		}
		var tName = String(safeGet(entry.track.name(), "")).toLowerCase();
		if (tName.indexOf("instrumental bus") >= 0 || tName.indexOf("music bus") >= 0 || tName.indexOf("inst bus") >= 0) {
			for (j = 0; j < entry.slots.length; j++) {
				devSlot = entry.slots[j];
				var dn = String(safeGet(devSlot.device.name(), "")).toLowerCase();
				if (devSlot.device.exists().get() && dn.indexOf("transition fx") >= 0 && devSlot.directIdSet["CONTENTS/PID30"]) {
					return { label: safeGet(entry.track.name(), "Instrumental Bus"), slot: devSlot, paramId: "CONTENTS/PID30", isTransition: true };
				}
			}
			for (j = 0; j < entry.slots.length; j++) {
				devSlot = entry.slots[j];
				if (devSlot.device.exists().get() && devSlot.directIdSet["CONTENTS/PID30"]) {
					return { label: safeGet(entry.track.name(), "Instrumental Bus"), slot: devSlot, paramId: "CONTENTS/PID30", isTransition: true };
				}
			}
			for (j = 0; j < entry.slots.length; j++) {
				devSlot = entry.slots[j];
				if (devSlot.device.exists().get() && devSlot.directIdSet["CONTENTS/CUTOFF"]) {
					return { label: safeGet(entry.track.name(), "Instrumental Bus"), slot: devSlot, paramId: "CONTENTS/CUTOFF", isTransition: false };
				}
			}
		}
	}
	// 2. Fallback: Transition FX or Filter on Master track.
	for (j = 0; j < masterFilterEntries.length; j++) {
		devSlot = masterFilterEntries[j];
		if (devSlot.device.exists().get() && devSlot.directIdSet["CONTENTS/PID30"]) {
			return { label: "Master", slot: devSlot, paramId: "CONTENTS/PID30", isTransition: true };
		}
	}
	for (j = 0; j < masterFilterEntries.length; j++) {
		devSlot = masterFilterEntries[j];
		if (devSlot.device.exists().get() && devSlot.directIdSet["CONTENTS/CUTOFF"]) {
			return { label: "Master", slot: devSlot, paramId: "CONTENTS/CUTOFF", isTransition: false };
		}
	}
	return null;
}

function isCutoffAtBottom(displayStr) {
	var s = String(displayStr || "").toLowerCase().trim();
	if (s === "" || s.indexOf("khz") >= 0) {
		return false;
	}
	var num = parseFloat(s);
	return !isNaN(num) && num <= 24.0;
}

function turnGlobalHpfKnob(delta) {
	var hit = findGlobalHpfTarget();
	if (!hit) {
		host.showPopupNotification("MPK225 -> 7:INST HPF (No Transition FX or Filter on Instrumental Bus / Master)");
		return;
	}
	var slot = hit.slot;
	var dev = slot.device;
	var pid = hit.paramId || "CONTENTS/CUTOFF";
	if (hit.isTransition) {
		dev.isEnabled().set(true);
		dev.incDirectParameterValueNormalized(pid, delta, KNOB_RESOLUTION);
		showKnobPopupDebounced("MPK225 " + hit.label, "7:INST HPF", function() {
			return slot.directDisplay[pid] || "";
		});
		return;
	}
	if (delta > 0) {
		dev.isEnabled().set(true);
	}
	dev.incDirectParameterValueNormalized(pid, delta, KNOB_RESOLUTION);
	if (delta < 0) {
		host.scheduleTask(function() {
			if (isCutoffAtBottom(slot.directDisplay[pid])) {
				dev.isEnabled().set(false);
			}
		}, 40);
	}
	showKnobPopupDebounced("MPK225 " + hit.label, "7:INST HPF", function() {
		var d = slot.directDisplay[pid] || "";
		return isCutoffAtBottom(d) ? ("Bypass / " + d) : d;
	});
}

function turnBankCKnob(knobIdx, delta) {
	var trName = safeGet(cursorTrack.name(), "Track");
	var prefix = "MPK225 Mixer (" + trName + ")";
	var lbl = BANK_C_LABELS[knobIdx] || "";
	switch (knobIdx) {
		case 0: // 1:TRACK VOL
			cursorTrack.volume().inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.volume().displayedValue(), ""); });
			return;
		case 1: // 2:PAN
			cursorTrack.pan().inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.pan().displayedValue(), ""); });
			return;
		case 2: // 3:SEND 1 WASH
			cursorTrack.getSend(0).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(0).displayedValue(), ""); });
			return;
		case 3: // 4:SEND 2 DELAY
			cursorTrack.getSend(1).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(1).displayedValue(), ""); });
			return;
		case 4: // 5:SEND 3 CRUNCH
			cursorTrack.getSend(2).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(2).displayedValue(), ""); });
			return;
		case 5: // 6:SEND 4 PLATE
			cursorTrack.getSend(3).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(3).displayedValue(), ""); });
			return;
		case 6: // 7:INST HPF
			turnGlobalHpfKnob(delta);
			return;
		case 7: // 8:MASTER VOL
			masterTrack.volume().inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced("MPK225 Master", lbl, function() { return safeGet(masterTrack.volume().displayedValue(), ""); });
			return;
	}
}

function setSlotMacroNormalized(slot, macroIdx, isOne) {
	if (!slot || !slot.device || !slot.device.exists().get()) {
		return;
	}
	var valFloat = isOne ? 1.0 : 0.0;
	var val128 = isOne ? 127 : 0;
	if (slot.rc && slot.rc.pageCount().get() > 0 && slot.rc.getParameter(macroIdx).exists().get()) {
		try {
			slot.rc.getParameter(macroIdx).setImmediately(valFloat);
			return;
		} catch (e) {
			try {
				slot.rc.getParameter(macroIdx).set(val128, 128);
				return;
			} catch (e2) {
			}
		}
	}
	var pid = "CONTENTS/PID" + (30 + macroIdx);
	if (slot.directIdSet && slot.directIdSet[pid]) {
		slot.device.setDirectParameterValueNormalized(pid, val128, 128);
	}
}

function setPrimaryMacroNormalized(macroIdx, isOne) {
	var valFloat = isOne ? 1.0 : 0.0;
	var val128 = isOne ? 127 : 0;
	if (primaryRemoteControls.pageCount().get() > 0 && primaryRemoteControls.getParameter(macroIdx).exists().get()) {
		try {
			primaryRemoteControls.getParameter(macroIdx).setImmediately(valFloat);
			return;
		} catch (e) {
			try {
				primaryRemoteControls.getParameter(macroIdx).set(val128, 128);
				return;
			} catch (e2) {
			}
		}
	}
	var pid = "CONTENTS/PID" + (30 + macroIdx);
	if (primaryDirectIdSet[pid]) {
		primaryDevice.setDirectParameterValueNormalized(pid, val128, 128);
	}
}

function findSelectedOrInstrumentalTransitionTarget() {
	var i, j, entry, devSlot;
	if (isTransitionFxDevice()) {
		return { kind: "primary", label: safeGet(cursorTrack.name(), "Selected Bus") };
	}
	var selName = String(safeGet(cursorTrack.name(), "")).toLowerCase().trim();
	if (selName !== "") {
		for (i = 0; i < globalBusEntries.length; i++) {
			entry = globalBusEntries[i];
			if (!entry.track.exists().get()) {
				continue;
			}
			if (String(safeGet(entry.track.name(), "")).toLowerCase().trim() === selName) {
				for (j = 0; j < entry.slots.length; j++) {
					devSlot = entry.slots[j];
					if (isSlotTransitionFx(devSlot)) {
						return { kind: "slot", slot: devSlot, label: safeGet(entry.track.name(), "Selected Bus") };
					}
				}
			}
		}
	}
	for (i = 0; i < globalBusEntries.length; i++) {
		entry = globalBusEntries[i];
		if (!entry.track.exists().get()) {
			continue;
		}
		var tName = String(safeGet(entry.track.name(), "")).toLowerCase();
		if (tName.indexOf("instrumental bus") >= 0 || tName.indexOf("music bus") >= 0 || tName.indexOf("inst bus") >= 0) {
			for (j = 0; j < entry.slots.length; j++) {
				devSlot = entry.slots[j];
				if (isSlotTransitionFx(devSlot)) {
					return { kind: "slot", slot: devSlot, label: safeGet(entry.track.name(), "Instrumental Bus") };
				}
			}
		}
	}
	for (j = 0; j < masterFilterEntries.length; j++) {
		devSlot = masterFilterEntries[j];
		if (isSlotTransitionFx(devSlot)) {
			return { kind: "slot", slot: devSlot, label: "Master" };
		}
	}
	return null;
}

function resetTargetTransitionFx(target, hpfOnly) {
	if (!target) {
		return false;
	}
	if (target.kind === "primary") {
		primaryDevice.isEnabled().set(true);
		var pRole = primaryBusFxRole() || "transition";
		var rest = BUS_FX_REST_BY_ROLE[pRole] || BUS_FX_REST_BY_ROLE.transition;
		if (hpfOnly) {
			setPrimaryMacroNormalized(0, false);
		} else {
			for (var k = 0; k < 8; k++) {
				setPrimaryMacroNormalized(k, rest[k] === 1);
			}
		}
		return true;
	}
	if (target.kind === "slot" && target.slot) {
		target.slot.device.isEnabled().set(true);
		var sRole = slotBusFxRole(target.slot) || "transition";
		var sRest = BUS_FX_REST_BY_ROLE[sRole] || BUS_FX_REST_BY_ROLE.transition;
		if (hpfOnly) {
			setSlotMacroNormalized(target.slot, 0, false);
		} else {
			for (var m = 0; m < 8; m++) {
				setSlotMacroNormalized(target.slot, m, sRest[m] === 1);
			}
		}
		return true;
	}
	return false;
}

function handleSoloToggleSwitch() {
	var trName = safeGet(cursorTrack.name(), "Track");
	var nextSolo = !cursorTrack.solo().get();
	cursorTrack.solo().toggle();
	sendTelemetry({ event: "switch", action: "solo", pressed: true, solo: nextSolo, mute: Boolean(cursorTrack.mute().get()) });
	host.showPopupNotification("MPK225 " + trName + " -> SOLO " + (nextSolo ? "ON" : "OFF"));
}

function handleMuteToggleSwitch() {
	var trName = safeGet(cursorTrack.name(), "Track");
	var nextMute = !cursorTrack.mute().get();
	cursorTrack.mute().toggle();
	sendTelemetry({ event: "switch", action: "mute", pressed: true, solo: Boolean(cursorTrack.solo().get()), mute: nextMute });
	host.showPopupNotification("MPK225 " + trName + " -> MUTE " + (nextMute ? "ON" : "OFF"));
}

function handleResetFxSwitch(hpfOnly) {
	var target = findSelectedOrInstrumentalTransitionTarget();
	if (!target) {
		host.showPopupNotification("MPK225 -> No Transition FX found on Selected Bus / Instrumental Bus");
		return;
	}
	resetTargetTransitionFx(target, hpfOnly);
	if (!hpfOnly) {
		activeCutHoldTarget = null;
	}
	host.showPopupNotification(
		hpfOnly
			? ("MPK225 -> HPF -> 0 (" + target.label + ")")
			: ("MPK225 -> RESET FX (" + target.label + ")")
	);
}

function handleResetAllSwitch() {
	var i, j, entry, devSlot;
	var count = 0;
	for (i = 0; i < globalBusEntries.length; i++) {
		entry = globalBusEntries[i];
		if (!entry.track.exists().get()) {
			continue;
		}
		for (j = 0; j < entry.slots.length; j++) {
			devSlot = entry.slots[j];
			if (isSlotTransitionFx(devSlot)) {
				resetTargetTransitionFx({ kind: "slot", slot: devSlot }, false);
				count++;
			}
		}
	}
	for (j = 0; j < masterFilterEntries.length; j++) {
		devSlot = masterFilterEntries[j];
		if (isSlotTransitionFx(devSlot)) {
			resetTargetTransitionFx({ kind: "slot", slot: devSlot }, false);
			count++;
		}
	}
	if (count === 0 && isTransitionFxDevice()) {
		resetTargetTransitionFx({ kind: "primary" }, false);
		count = 1;
	}
	activeCutHoldTarget = null;
	host.showPopupNotification("MPK225 -> RESET ALL BUSES (" + count + " Transition FX reset)");
}

function handleS1ResetSwitch(pressed) {
	var now = Date.now();
	if (pressed) {
		if (s1LastTapMs > 0 && (now - s1LastTapMs) <= 450) {
			s1HoldToken++;
			s1LastTapMs = 0;
			s1HeldFiredAll = true;
			handleResetAllSwitch();
			sendTelemetry({ event: "switch", action: "reset_all", pressed: true, source: "switch" });
			return;
		}
		s1LastTapMs = now;
		s1HeldFiredAll = false;
		s1HoldToken++;
		var tok = s1HoldToken;
		handleResetFxSwitch(false);
		sendTelemetry({ event: "switch", action: "reset_fx", pressed: true, source: "switch" });
		host.scheduleTask(function() {
			if (tok === s1HoldToken && !s1HeldFiredAll) {
				s1HeldFiredAll = true;
				handleResetAllSwitch();
				sendTelemetry({ event: "switch", action: "reset_all", pressed: true, source: "switch" });
			}
		}, 550);
	} else {
		s1HoldToken++;
		if (!s1HeldFiredAll && (s1LastTapMs === 0 || (now - s1LastTapMs) > 700)) {
			s1LastTapMs = now;
			handleResetFxSwitch(false);
			sendTelemetry({ event: "switch", action: "reset_fx", pressed: true, source: "switch" });
		}
		s1HeldFiredAll = false;
	}
}

function handleCutHoldSwitch(pressed) {
	var target = pressed
		? findSelectedOrInstrumentalTransitionTarget()
		: (activeCutHoldTarget || findSelectedOrInstrumentalTransitionTarget());
	if (!target) {
		if (pressed) {
			host.showPopupNotification("MPK225 -> CUT HOLD (No Transition FX found)");
		}
		activeCutHoldTarget = null;
		return;
	}
	if (pressed) {
		activeCutHoldTarget = target;
		if (target.kind === "primary") {
			primaryDevice.isEnabled().set(true);
			setPrimaryMacroNormalized(7, false);
		} else if (target.slot) {
			target.slot.device.isEnabled().set(true);
			setSlotMacroNormalized(target.slot, 7, false);
		}
		host.showPopupNotification("MPK225 -> CUT HOLD ON (" + target.label + ")");
	} else {
		if (target.kind === "primary") {
			setPrimaryMacroNormalized(7, true);
		} else if (target.slot) {
			setSlotMacroNormalized(target.slot, 7, true);
		}
		activeCutHoldTarget = null;
		host.showPopupNotification("MPK225 -> CUT RELEASED (" + target.label + ")");
	}
}

function shouldTriggerResetSwitch(ccNum, pressed) {
	var now = Date.now();
	if (pressed) {
		lastSwitchPressMs[ccNum] = now;
		return true;
	}
	var prev = lastSwitchPressMs[ccNum] || 0;
	if (prev === 0 || (now - prev) > 700) {
		lastSwitchPressMs[ccNum] = now;
		return true;
	}
	return false;
}

function showWrongBankWarning(status) {
	var bankLetter = (status === STATUS.ControllerBankB) ? "B" : "C";
	lastWrongBankSent = bankLetter;
	sendTelemetry({ event: "wrong_bank", bank: bankLetter });
	var now = Date.now();
	if (now - lastWrongBankPopupMs < 850) {
		return;
	}
	lastWrongBankPopupMs = now;
	host.showPopupNotification("MPK225 WRONG BANK (" + bankLetter + ") -> Switch Control Bank to BANK A!");
}

function notifyBankAOk() {
	if (lastWrongBankSent !== "") {
		lastWrongBankSent = "";
		sendTelemetry({ event: "bank_ok", bank: "A" });
	}
}

function handleConfigPacket(rawBytes) {
	try {
		var msg = JSON.parse(signedBytesToString(rawBytes));
		if (!msg || typeof msg !== "object") {
			return;
		}
		if (msg.cmd === "config") {
			if (msg.padMode === "chords" || msg.padMode === "sections" || msg.padMode === "drums" || msg.padMode === "tracking") {
				if (msg.padMode !== mpkPadMode) {
					releaseAllChordPads();
					mpkPadMode = msg.padMode;
				}
			}
			if (typeof msg.singleBankLock === "boolean") {
				singleBankLock = msg.singleBankLock;
			}
			if (msg.switchMode === "default" || msg.switchMode === "bus_fx") {
				switchMode = msg.switchMode;
			}
			if (msg.chords && msg.chords.length === 4) {
				mpkChords = msg.chords;
			}
			if (msg.extraChords && msg.extraChords.length === 8) {
				mpkExtraChords = msg.extraChords;
			}
		} else if (msg.cmd === "chord_preview") {
			var pKey = "ui_" + String(msg.index !== undefined ? msg.index : 0);
			if (msg.pressed) {
				playChordNotes(pKey, msg.notes || [], msg.vel || 96);
			} else {
				releaseChordPadNotes(pKey);
			}
		} else if (msg.cmd === "track_nav") {
			if (msg.dir === "prev") {
				cursorTrack.selectPrevious();
			} else if (msg.dir === "next") {
				cursorTrack.selectNext();
			}
		} else if (msg.cmd === "tracking_action") {
			if (msg.action === "loop_rec" && transport) {
				transport.isArrangerLoopEnabled().set(true);
				transport.record();
				host.showPopupNotification("MPK225 TRACKING -> LOOP REC");
			} else if (msg.action === "undo_take" && application) {
				application.undo();
				host.showPopupNotification("MPK225 TRACKING -> UNDO BAD TAKE");
			} else if (msg.action === "mark_good") {
				host.showPopupNotification("MPK225 TRACKING -> MARKED GOOD TAKE");
			}
		} else if (msg.cmd === "ping") {
			sendTelemetry({ event: "pong", version: "2.1" });
		}
	} catch (e) {
	}
}

function init() {
	host.getMidiInPort(0).setMidiCallback(onMidi);
	host.getMidiInPort(0).setSysexCallback(onSysex);
	host.getMidiOutPort(0).setShouldSendMidiBeatClock(true);

	var MPK225Keys = host.getMidiInPort(0).createNoteInput("Keys", "?0????");
	// Empty filter ("000000") keeps Hold FX / Section / Tracking pads silent on synths;
	// onMidi injects exact drum notes (Drum Mode) or polyphonic chords (Chords Mode) via sendRawMidiEvent.
	MPK225Pads = host.getMidiInPort(0).createNoteInput("Pads", "000000");
	MPK225Keys.setShouldConsumeEvents(false);
	MPK225Pads.setShouldConsumeEvents(false);
	MPK225Keys.assignPolyphonicAftertouchToExpression(0, NoteExpression.TIMBRE_UP, 5);

	try {
		host.addDatagramPacketObserver("MPK225 Companion Config", CONFIG_UDP_PORT, handleConfigPacket);
	} catch (e) {
		host.println("MPK225 config UDP bind skipped: " + e);
	}

	host.getNotificationSettings().setShouldShowSelectionNotifications(true);
	host.getNotificationSettings().setShouldShowChannelSelectionNotifications(true);
	try {
		application = host.createApplication();
	} catch (e) {
		application = null;
	}
	host.getNotificationSettings().setShouldShowTrackSelectionNotifications(true);
	host.getNotificationSettings().setShouldShowDeviceSelectionNotifications(true);
	host.getNotificationSettings().setShouldShowDeviceLayerSelectionNotifications(true);
	host.getNotificationSettings().setShouldShowPresetNotifications(true);
	host.getNotificationSettings().setShouldShowMappingNotifications(true);
	host.getNotificationSettings().setShouldShowValueNotifications(true);

	transport = host.createTransport();
	masterTrack = host.createMasterTrack(0);
	masterTrack.volume().markInterested();
	masterTrack.volume().displayedValue().markInterested();

	// Global bus Transition FX & HPF lookup across nested buses and Master.
	function registerFilterSlot(dev) {
		var rc = dev.createCursorRemoteControlsPage(8);
		rc.pageCount().markInterested();
		rc.getName().markInterested();
		for (var rci = 0; rci < 8; rci++) {
			rc.getParameter(rci).exists().markInterested();
			rc.getParameter(rci).value().markInterested();
			rc.getParameter(rci).displayedValue().markInterested();
		}
		var slot = { device: dev, rc: rc, directIdSet: {}, directDisplay: {} };
		dev.exists().markInterested();
		dev.name().markInterested();
		dev.isEnabled().markInterested();
		dev.addDirectParameterIdObserver(function(ids) {
			slot.directIdSet = toIdSet(ids);
		});
		dev.addDirectParameterValueDisplayObserver(32, function(id, display) {
			slot.directDisplay[String(id)] = String(display || "");
		});
		return slot;
	}

	globalBusTrackBank = host.createTrackBank(48, 0, 0, true);
	globalBusEntries = [];
	for (var gi = 0; gi < 48; gi++) {
		var gTrack = globalBusTrackBank.getItemAt(gi);
		gTrack.exists().markInterested();
		gTrack.name().markInterested();
		var gDevBank = gTrack.createDeviceBank(4);
		globalBusEntries.push({
			track: gTrack,
			slots: [
				registerFilterSlot(gDevBank.getDevice(0)),
				registerFilterSlot(gDevBank.getDevice(1)),
				registerFilterSlot(gDevBank.getDevice(2)),
				registerFilterSlot(gDevBank.getDevice(3))
			]
		});
	}

	var masterDevBank = masterTrack.createDeviceBank(4);
	masterFilterEntries = [];
	for (var mi = 0; mi < 4; mi++) {
		masterFilterEntries.push(registerFilterSlot(masterDevBank.getDevice(mi)));
	}

	cursorTrack = host.createCursorTrack("MPK225_TRACK", "Selected Track", 4, 0, true);
	cursorTrack.name().markInterested();
	cursorTrack.volume().markInterested();
	cursorTrack.volume().value().markInterested();
	cursorTrack.volume().displayedValue().markInterested();
	cursorTrack.volume().value().addValueObserver(function(v) {
		pushLiveKnobTelemetry(7, v, safeGet(cursorTrack.volume().displayedValue(), ""), "track_vol");
	});
	cursorTrack.volume().displayedValue().addValueObserver(function(disp) {
		pushLiveKnobTelemetry(7, cursorTrack.volume().value().get(), disp, "track_vol");
	});
	cursorTrack.pan().markInterested();
	cursorTrack.pan().value().markInterested();
	cursorTrack.pan().displayedValue().markInterested();
	cursorTrack.pan().value().addValueObserver(function(v) {
		if (!primaryDevice || !primaryDevice.exists().get()) {
			pushLiveKnobTelemetry(1, v, safeGet(cursorTrack.pan().displayedValue(), ""), "track_pan");
		}
	});
	cursorTrack.arm().markInterested();
	cursorTrack.mute().markInterested();
	cursorTrack.solo().markInterested();
	for (var s = 0; s < 4; s++) {
		cursorTrack.getSend(s).markInterested();
		cursorTrack.getSend(s).displayedValue().markInterested();
	}

	// Primary instrument / rig cursor locked to selected track.
	primaryDevice = cursorTrack.createCursorDevice(
		"MPK225_PRIMARY",
		"Primary Instrument",
		0,
		CursorDeviceFollowMode.FIRST_INSTRUMENT_OR_DEVICE
	);
	primaryDevice.name().markInterested();
	primaryDevice.hasDrumPads().markInterested();
	primaryDevice.hasLayers().markInterested();
	primaryDevice.exists().markInterested();

	primaryRemoteControls = primaryDevice.createCursorRemoteControlsPage(8);
	primaryRemoteControls.pageCount().markInterested();
	primaryRemoteControls.selectedPageIndex().markInterested();
	primaryRemoteControls.getName().markInterested();
	for (var p = 0; p < 8; p++) {
		(function(idx) {
			var rcParam = primaryRemoteControls.getParameter(idx);
			rcParam.exists().markInterested();
			rcParam.name().markInterested();
			rcParam.value().markInterested();
			rcParam.displayedValue().markInterested();
			rcParam.setIndication(true);
			if (idx < 7) {
				rcParam.value().addValueObserver(function(v) {
					if (rcParam.exists().get()) {
						pushLiveKnobTelemetry(idx, v, safeGet(rcParam.displayedValue(), ""), isTransitionFxDevice() ? "bus_fx" : "primary");
					}
				});
			}
		})(p);
	}

	primaryDevice.addDirectParameterIdObserver(function(ids) {
		primaryDirectIdSet = toIdSet(ids);
	});
	primaryDevice.addDirectParameterValueDisplayObserver(32, function(id, display) {
		primaryDirectDisplay[String(id)] = String(display || "");
	});

	// Focused device cursor for Bank B (secondary FX editing).
	selectedDevice = cursorTrack.createCursorDevice(
		"MPK225_FOCUSED",
		"Focused Device",
		0,
		CursorDeviceFollowMode.FOLLOW_SELECTION
	);
	selectedDevice.name().markInterested();
	selectedRemoteControls = selectedDevice.createCursorRemoteControlsPage(8);
	selectedRemoteControls.pageCount().markInterested();
	for (var sp = 0; sp < 8; sp++) {
		var selParam = selectedRemoteControls.getParameter(sp);
		selParam.exists().markInterested();
		selParam.name().markInterested();
		selParam.displayedValue().markInterested();
		selParam.setIndication(false);
	}

	// Drum Machine GLOBAL_EFFECT_CHAIN / POST_FX EQ-5 access (whole-kit Drum Bus & Tone).
	postFxSlot = primaryDevice.getCursorSlot();
	primaryDevice.addSlotsObserver(function(slots) {
		if (!slots || slots.length === 0) {
			return;
		}
		var chosen = slots[0];
		for (var i = 0; i < slots.length; i++) {
			var sl = String(slots[i] || "");
			if (sl === "GLOBAL_EFFECT_CHAIN" || sl === "POST_FX") {
				chosen = sl;
				break;
			}
		}
		postFxSlot.selectSlot(chosen);
	});
	var postFxBank = postFxSlot.createDeviceBank(1);
	postFxEq = postFxBank.getDevice(0);
	postFxEq.exists().markInterested();
	postFxEq.name().markInterested();
	postFxEq.addDirectParameterIdObserver(function(ids) {
		postFxEqDirectIdSet = toIdSet(ids);
	});
	postFxEq.addDirectParameterValueDisplayObserver(32, function(id, display) {
		var key = String(id);
		var valStr = String(display || "");
		postFxEqDirectDisplay[key] = valStr;
		if (key === "CONTENTS/TYPE1") {
			postFxEqType1Display = valStr;
		}
	});

	// Guitar / Bass FX Layer rig access (Amp + Chorus+/Tool + Reverb).
	layerBank = primaryDevice.createLayerBank(1);
	var layer0Bank = layerBank.getItemAt(0).createDeviceBank(4);
	rigDev0 = layer0Bank.getDevice(0);
	rigDev1 = layer0Bank.getDevice(1);
	rigDev2 = layer0Bank.getDevice(2);

	rigDev0.exists().markInterested();
	rigDev0.name().markInterested();
	rigDev0.addDirectParameterIdObserver(function(ids) {
		rigDev0DirectIdSet = toIdSet(ids);
	});
	rigDev0.addDirectParameterValueDisplayObserver(32, function(id, display) {
		rigDev0DirectDisplay[String(id)] = String(display || "");
	});

	rigDev1.exists().markInterested();
	rigDev1.name().markInterested();
	rigDev1.addDirectParameterIdObserver(function(ids) {
		rigDev1DirectIdSet = toIdSet(ids);
	});
	rigDev1.addDirectParameterValueDisplayObserver(32, function(id, display) {
		rigDev1DirectDisplay[String(id)] = String(display || "");
	});

	rigDev2.exists().markInterested();
	rigDev2.name().markInterested();
	rigDev2.addDirectParameterIdObserver(function(ids) {
		rigDev2DirectIdSet = toIdSet(ids);
	});
	rigDev2.addDirectParameterValueDisplayObserver(32, function(id, display) {
		rigDev2DirectDisplay[String(id)] = String(display || "");
	});

	cursorTrack.name().addValueObserver(function(nm) {
		var cur = String(nm || "");
		if (cur !== lastTrackName) {
			lastTrackName = cur;
			sendTelemetry({ event: "track_changed", track: cur });
			scheduleModePopup();
		}
	});

	transport.isPlaying().addValueObserver(function(on) {
		isPlay = on;
		sendTelemetry({ event: "transport", playing: Boolean(on) });
	});

	cursorTrack.solo().addValueObserver(function(on) {
		sendTelemetry({ event: "track_flags", solo: Boolean(on), mute: Boolean(cursorTrack.mute().get()) });
	});
	cursorTrack.mute().addValueObserver(function(on) {
		sendTelemetry({ event: "track_flags", solo: Boolean(cursorTrack.solo().get()), mute: Boolean(on) });
	});

	sendTelemetry({ event: "ready", bank: "A" });
	host.println("Akai MPK225 Linear v2.0 initialized (4-Bank Pad Deck + Bus/Transition FX + Drum Bus / Primary Macros / Amp Rig + Mixer).");
}

function onMidi(status, data1, data2) {
	// 2x4 MPK225 Pads across all 4 Hardware Pad Banks (Channel 10 / 0x99 & 0x89, Notes 36..67):
	//   Pad Bank A (36..43): P1..P4 = momentary FX/stutter pads;
	//                        P5..P8 = CHORDS (in-key polyphonic) / SECTIONS / TRACKING (Loop Rec, Undo, Mark Good)
	//   Pad Bank B (44..51): Hold FX / companion action pads
	//   Pad Bank C (52..59): Extended 8 in-key producer chords
	//   Pad Bank D (60..67): 8 synth/FX archetype quick-load pads
	// Auto-switches Pad Banks A & B (36..51) to playable 16-pad GM Drums when a Drum track or DRUMS mode is active.
	var msgType = status & 0xF0;
	var msgChan = status & 0x0F;
	if ((msgType === 0x90 || msgType === 0x80) && msgChan === 9) {
		var noteOn = (msgType === 0x90) && (data2 > 0);
		var isDrumMode = (mpkPadMode === "drums") || primaryDevice.hasDrumPads().get();
		if (!noteOn && activeFxPadRoutes[data1]) {
			var relRoute = activeFxPadRoutes[data1];
			delete activeFxPadRoutes[data1];
			sendTelemetry({ event: "pad", bank: relRoute.bank, index: relRoute.index, note: data1, pressed: false, vel: data2, mode: relRoute.mode });
			if (isDrumMode && data1 >= 36 && data1 <= 51 && MPK225Pads) {
				MPK225Pads.sendRawMidiEvent(status, data1, data2);
			}
			return;
		}
		if (isDrumMode && data1 >= 36 && data1 <= 51) {
			if (MPK225Pads) {
				MPK225Pads.sendRawMidiEvent(status, data1, data2);
			}
			var drumBank = (data1 < 44) ? "A" : "B";
			var drumIdx = (data1 - 36) % 8;
			sendTelemetry({ event: "pad", bank: drumBank, index: drumIdx, note: data1, pressed: noteOn, vel: data2, mode: "drums" });
			return;
		}
		if (data1 >= 36 && data1 <= 43) {
			var padIdx = data1 - 36;
			if (padIdx <= 3) {
				if (noteOn) {
					activeFxPadRoutes[data1] = { bank: "A", index: padIdx, mode: "fx" };
				}
				sendTelemetry({ event: "pad", bank: "A", index: padIdx, note: data1, pressed: noteOn, vel: data2, mode: "fx" });
			} else {
				var topSlot = padIdx - 4;
				if (mpkPadMode === "chords") {
					if (noteOn) {
						playChordNotes("A_" + padIdx, mpkChords[topSlot] || [], data2);
					} else {
						releaseChordPadNotes("A_" + padIdx);
					}
					sendTelemetry({ event: "pad", bank: "A", index: padIdx, note: data1, pressed: noteOn, vel: data2, mode: "chords" });
				} else if (mpkPadMode === "tracking") {
					if (noteOn) {
						if (topSlot === 0 && transport) {
							transport.isArrangerLoopEnabled().set(true);
							transport.record();
							host.showPopupNotification("MPK225 TRACKING -> LOOP REC");
						} else if (topSlot === 1 && application) {
							application.undo();
							host.showPopupNotification("MPK225 TRACKING -> UNDO BAD TAKE");
						} else if (topSlot === 3) {
							host.showPopupNotification("MPK225 TRACKING -> MARKED GOOD TAKE");
						}
					}
					sendTelemetry({ event: "pad", bank: "A", index: padIdx, note: data1, pressed: noteOn, vel: data2, mode: "tracking" });
				} else {
					sendTelemetry({ event: "pad", bank: "A", index: padIdx, note: data1, pressed: noteOn, vel: data2, mode: "sections" });
				}
			}
			return;
		}
		if (data1 >= 44 && data1 <= 51) {
			var bIdx = data1 - 44;
			if (noteOn) {
				activeFxPadRoutes[data1] = { bank: "B", index: bIdx, mode: "bank_b" };
			}
			sendTelemetry({ event: "pad", bank: "B", index: bIdx, note: data1, pressed: noteOn, vel: data2, mode: "bank_b" });
			return;
		}
		if (data1 >= 52 && data1 <= 59) {
			var cIdx = data1 - 52;
			if (noteOn) {
				playChordNotes("C_" + cIdx, mpkExtraChords[cIdx] || [], data2);
			} else {
				releaseChordPadNotes("C_" + cIdx);
			}
			sendTelemetry({ event: "pad", bank: "C", index: cIdx, note: data1, pressed: noteOn, vel: data2, mode: "bank_c" });
			return;
		}
		if (data1 >= 60 && data1 <= 67) {
			var dIdx = data1 - 60;
			sendTelemetry({ event: "pad", bank: "D", index: dIdx, note: data1, pressed: noteOn, vel: data2, mode: "bank_d" });
			return;
		}
		return;
	}

	var pressed = data2 > 64;

	if (!isChannelController(status)) {
		return;
	}

	if (data1 >= CC.K1 && data1 <= CC.K8) {
		var knobIdx = data1 - CC.K1;
		var delta = decodeRelativeDelta(data2);
		if (delta === 0) {
			return;
		}
		if (singleBankLock && (status === STATUS.ControllerBankB || status === STATUS.ControllerBankC)) {
			showWrongBankWarning(status);
			return;
		}
		switch (status) {
			case STATUS.ControllerBankA:
			case 176:
				notifyBankAOk();
				turnPrimaryInstrumentKnob(knobIdx, delta);
				return;
			case STATUS.ControllerBankB:
				var fParam = selectedRemoteControls.getParameter(knobIdx);
				fParam.inc(delta, KNOB_RESOLUTION);
				var fDev = safeGet(selectedDevice.name(), "Device");
				var fLbl = (knobIdx + 1) + ":" + safeGet(fParam.name(), "Param " + (knobIdx + 1));
				showKnobPopupDebounced("MPK225 " + fDev, fLbl, function() { return safeGet(fParam.displayedValue(), ""); });
				return;
			case STATUS.ControllerBankC:
				turnBankCKnob(knobIdx, delta);
				return;
		}
	}

	if (singleBankLock) {
		if (data1 >= CC.S1B && data1 <= CC.S4B) {
			showWrongBankWarning(STATUS.ControllerBankB);
			return;
		}
		if (data1 >= CC.S1C && data1 <= CC.S4C) {
			showWrongBankWarning(STATUS.ControllerBankC);
			return;
		}
	}

	if (switchMode === "bus_fx" && data1 >= CC.S1A && data1 <= CC.S4A) {
		notifyBankAOk();
		switch (data1) {
			case CC.S1A:
				handleS1ResetSwitch(pressed);
				return;
			case CC.S2A:
				if (shouldTriggerResetSwitch(data1, pressed)) {
					handleSoloToggleSwitch();
				}
				return;
			case CC.S3A:
				if (shouldTriggerResetSwitch(data1, pressed)) {
					handleMuteToggleSwitch();
				}
				return;
			case CC.S4A:
				handleCutHoldSwitch(pressed);
				sendTelemetry({ event: "switch", action: "cut_hold", pressed: pressed, source: "switch" });
				return;
		}
	}

	switch (data1) {
		case CC.S1A:
		case CC.S1B:
		case CC.S1C:
			isShift = pressed;
			return;
	}

	if (!pressed) {
		return;
	}

	switch (data1) {
		case CC.LOOP:
			if (isShift) { transport.returnToArrangement(); } else { transport.isArrangerLoopEnabled().toggle(); }
			break;
		case CC.PLAY:
			if (isShift) { transport.returnToArrangement(); } else { transport.play(); }
			break;
		case CC.STOP:
			if (isShift) { transport.resetAutomationOverrides(); } else { transport.stop(); }
			break;
		case CC.REC:
			if (isShift) { cursorTrack.arm().toggle(); } else { transport.record(); }
			break;
		case CC.REW:
			if (isShift) { cursorTrack.selectPrevious(); } else { transport.rewind(); }
			break;
		case CC.FF:
			if (isShift) { cursorTrack.selectNext(); } else { transport.fastForward(); }
			break;
		case CC.S2A:
			primaryRemoteControls.selectPreviousPage(true);
			scheduleModePopup();
			break;
		case CC.S2B:
			primaryRemoteControls.selectNextPage(true);
			scheduleModePopup();
			break;
		case CC.S3A:
			cursorTrack.selectPrevious();
			break;
		case CC.S3B:
			cursorTrack.selectNext();
			break;
		case CC.S4A:
			if (isShift) { primaryDevice.switchToPreviousPreset(); } else { primaryDevice.switchToNextPreset(); }
			break;
		case CC.S4B:
			if (isShift) { cursorTrack.mute().toggle(); } else { cursorTrack.solo().toggle(); }
			break;
	}
}

function onSysex(data) {
}

function exit() {
}
