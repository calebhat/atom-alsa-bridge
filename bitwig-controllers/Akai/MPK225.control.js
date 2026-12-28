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

// Strictly 1:1 linear hardware encoder resolution (zero acceleration curve).
var KNOB_RESOLUTION = 100;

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

var DRUM_BUS_LABELS = [
	"1:LOW PUNCH",
	"2:LOW-MID CLEAN",
	"3:SNAP / ATTACK",
	"4:HAT AIR",
	"5:WASH SEND",
	"6:BOUNCE SEND",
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
	"4:SEND 2 BOUNCE",
	"5:SEND 3 CRUNCH",
	"",
	"",
	"8:MASTER VOL"
];

var isShift = false;
var isPlay = false;

var transport = null;
var masterTrack = null;
var cursorTrack = null;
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

function isDirectMacroSynth() {
	if (hasDirectSynthMacros()) {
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
	return "MPK225 -> " + trName + ": " + (devName || "No Device");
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

function turnDrumKnob(knobIdx, delta) {
	// Whole-Kit Drum Bus & Tone Mode (zero individual drum-pad cell volume mutations):
	// K1 1:LOW PUNCH | K2 2:LOW-MID CLEAN | K3 3:SNAP / ATTACK | K4 4:HAT AIR
	// K5 5:WASH SEND | K6 6:BOUNCE SEND   | K7 7:CRUNCH SEND   | K8 8:KIT LEVEL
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
		case 5: // 6:BOUNCE SEND (Send 1)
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

function turnPrimaryInstrumentKnob(knobIdx, delta) {
	var trName = safeGet(cursorTrack.name(), "Track");
	var prefix = "MPK225 " + trName;

	// 1. Standard Remote Control Page (Polymer, Poly Grid, Sampler, mapped VST macros, etc.)
	if (primaryRemoteControls.pageCount().get() > 0 && primaryRemoteControls.getParameter(knobIdx).exists().get()) {
		if ((!primaryDevice.hasDrumPads().get() && !isAmpRigMode()) || isCustomRemotePageActive(primaryRemoteControls)) {
			var rcP = primaryRemoteControls.getParameter(knobIdx);
			rcP.inc(delta, KNOB_RESOLUTION);
			var rcLabel = isDirectMacroSynth()
				? SYNTH_MACRO_LABELS[knobIdx]
				: ((knobIdx + 1) + ":" + (safeGet(rcP.name(), "Macro " + (knobIdx + 1))));
			showKnobPopupDebounced(prefix, rcLabel, function() { return safeGet(rcP.displayedValue(), ""); });
			return;
		}
	}

	// 2. Zero-setup direct 8-macro VST3 fallback (CONTENTS/PID30..PID37)
	if (hasDirectSynthMacros()) {
		var pid = "CONTENTS/PID" + (30 + knobIdx);
		if (primaryDirectIdSet[pid]) {
			primaryDevice.incDirectParameterValueNormalized(pid, delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, SYNTH_MACRO_LABELS[knobIdx], function() { return primaryDirectDisplay[pid] || ""; });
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
	}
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
		case 3: // 4:SEND 2 BOUNCE
			cursorTrack.getSend(1).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(1).displayedValue(), ""); });
			return;
		case 4: // 5:SEND 3 CRUNCH
			cursorTrack.getSend(2).inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced(prefix, lbl, function() { return safeGet(cursorTrack.getSend(2).displayedValue(), ""); });
			return;
		case 7: // 8:MASTER VOL
			masterTrack.volume().inc(delta, KNOB_RESOLUTION);
			showKnobPopupDebounced("MPK225 Master", lbl, function() { return safeGet(masterTrack.volume().displayedValue(), ""); });
			return;
	}
}

function init() {
	host.getMidiInPort(0).setMidiCallback(onMidi);
	host.getMidiInPort(0).setSysexCallback(onSysex);
	host.getMidiOutPort(0).setShouldSendMidiBeatClock(true);

	var MPK225Keys = host.getMidiInPort(0).createNoteInput("Keys", "?0????");
	var MPK225Pads = host.getMidiInPort(0).createNoteInput("Pads", "?9????");
	MPK225Keys.setShouldConsumeEvents(false);
	MPK225Pads.setShouldConsumeEvents(false);
	MPK225Keys.assignPolyphonicAftertouchToExpression(0, NoteExpression.TIMBRE_UP, 5);

	host.getNotificationSettings().setShouldShowSelectionNotifications(true);
	host.getNotificationSettings().setShouldShowChannelSelectionNotifications(true);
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

	cursorTrack = host.createCursorTrack("MPK225_TRACK", "Selected Track", 3, 0, true);
	cursorTrack.name().markInterested();
	cursorTrack.volume().markInterested();
	cursorTrack.volume().displayedValue().markInterested();
	cursorTrack.pan().markInterested();
	cursorTrack.pan().displayedValue().markInterested();
	cursorTrack.arm().markInterested();
	cursorTrack.mute().markInterested();
	cursorTrack.solo().markInterested();
	for (var s = 0; s < 3; s++) {
		cursorTrack.getSend(s).markInterested();
		cursorTrack.getSend(s).displayedValue().markInterested();
	}

	// Primary instrument / rig cursor locked to selected track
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
		var rcParam = primaryRemoteControls.getParameter(p);
		rcParam.exists().markInterested();
		rcParam.name().markInterested();
		rcParam.displayedValue().markInterested();
		rcParam.setIndication(true);
	}

	primaryDevice.addDirectParameterIdObserver(function(ids) {
		primaryDirectIdSet = toIdSet(ids);
	});
	primaryDevice.addDirectParameterValueDisplayObserver(32, function(id, display) {
		primaryDirectDisplay[String(id)] = String(display || "");
	});

	// Focused device cursor for Bank B (secondary FX editing)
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

	// Drum Machine GLOBAL_EFFECT_CHAIN / POST_FX EQ-5 access (whole-kit Drum Bus & Tone)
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

	// Live Guitar / Live Bass FX Layer rig access (Amp + Chorus+/Tool + Reverb)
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
			scheduleModePopup();
		}
	});

	transport.isPlaying().addValueObserver(function(on) {
		isPlay = on;
	});

	host.println("Akai MPK225 v2.0 initialized (Bank A: Whole-Kit Drum Bus / Primary Macros / Amp Rig, Bank B: Focused Device, Bank C: Mixer).");
}

function onMidi(status, data1, data2) {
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
		switch (status) {
			case STATUS.ControllerBankA:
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
