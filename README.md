# Oscillatorium

**Version 1.14**

Source code and issues: <https://github.com/TagtTheSpellcaster/Oscillatorium>

A virtual modular synthesizer that runs in the browser. It is written in plain JavaScript on top of the Web Audio API, with no dependencies and no build step. Modules are connected with patch cables, as on a hardware modular synth, and the sound is produced by the signal path you build.

## Contents

1. [Features](#features)
2. [Running it](#running-it)
3. [Getting started](#getting-started)
4. [User interface](#user-interface)
5. [How a subtractive synthesizer works](#how-a-subtractive-synthesizer-works)
6. [Module reference](#module-reference)
7. [Presets](#presets)
8. [Saving and loading patches](#saving-and-loading-patches)
9. [Keyboard](#keyboard)
10. [MIDI keyboard](#midi-keyboard)
11. [Technical notes](#technical-notes)
12. [Files](#files)
13. [License](#license)

## Features

- 15 modules: 2 VCOs, noise generator, 4-channel mixer, VCF, VCA, delay, 2 ADSR envelopes, LFO, attenuator/offset, keyboard controller (with modulation wheel), arpeggiator, 16-step sequencer and output.
- Patch cables with three signal types (audio, CV, gate), drawn as curves and colour-coded.
- Cables can be dragged in either direction; compatible jacks are highlighted while dragging.
- Modules can be rearranged in a 7 × 3 slot grid by dragging them by the title bar. Dropping a module on an occupied slot swaps the two modules. The wide SEQUENCER is fixed at the left of the third row (two slots); the other slots of that row are free.
- Exponential or linear envelopes (CURVE on each ADSR) and selectable note priority (last, lowest or highest key).
- Twelve presets, including an empty patch (INIT).
- Patches can be saved to and loaded from JSON files; the last session is restored automatically.
- MIDI keyboard input through the Web MIDI API (notes, pitch bend, channel and device selection).
- Choices among a few options (filter type, LFO wave, arpeggiator pattern...) are made with buttons, not drop-down menus.
- Slight random pitch drift of the oscillators, which can be turned off (DRIFT button).
- Oscillators with four waveforms at once (sine, triangle, sawtooth, square, each with its own level) and hard sync between oscillators.
- Integrated interactive tutorial with fifteen lessons. Technical terms (VCO, VCF, CV, gate, cutoff...) are underlined with dots in the lesson text; hover, focus (Tab) or tap one to read a short definition.
- Fits the screen: when the window is narrower than the rack the whole interface is scaled down (on touch screens also in height, so that nothing needs scrolling). Cables, modules and knobs can be operated by touch; a FULL button switches full screen on and off where the browser allows it.
- Playable with the on-screen keyboard, the computer keyboard or a touch screen.

## Running it

Open `index.html` in a recent desktop browser; no server is needed. The synth is developed and tested with Chromium. Other browsers that implement the Web Audio API should work but have not been tested.

**Installing as an app.** When the page is served over HTTPS (for example from GitHub Pages) or from `localhost`, the browser offers to install Oscillatorium (install icon in the address bar of Chrome and Edge). The installed app opens in its own window and also works offline: a service worker (`sw.js`) keeps a copy of the files, and online it always loads the latest version first. This does not work when `index.html` is opened directly from disk (`file://`); the synth itself works there as before. Release note: change `CACHE_NAME` in `sw.js` with each new version.

Browsers do not allow audio to start without a user action, so the synth is silent until you press **START SYNTH**.

## Getting started

1. Press **START SYNTH**. The BASIC SYNTH preset is loaded.
2. Play some notes with the keys `A W S E D F T G Y H U J K` of your computer keyboard, or click the on-screen keys.
3. Open the **TUTORIAL** (top bar). Lessons 1 to 7 build a patch from scratch, one cable at a time. If the continuous sound of the first lessons is too much, use **MUTE**. If you hear nothing, lesson 14 lists what to check.
4. Choose **INIT PATCH** in the preset menu to remove all cables and reset all knobs, and build a patch yourself.

## User interface

| Element | Function |
|---|---|
| **START SYNTH** | Creates the audio context and loads BASIC SYNTH. Required before any sound. |
| **TUTORIAL** | Opens or closes the tutorial panel. |
| **PRESET** | Loads a ready-made patch. Cables are replaced and every knob returns to its initial value. |
| **RESET PATCH** | Removes all cables and loads BASIC SYNTH. |
| **MUTE** | Silences the output without touching the patch (button reads UNMUTE while active). Also available in the tutorial panel. Not saved with patches and reset on reload. |
| **SAVE / LOAD** | Saves the current patch to a JSON file, or loads one. See [Saving and loading patches](#saving-and-loading-patches). |
| **ENABLE MIDI** | Asks the browser for access to MIDI inputs. See [MIDI keyboard](#midi-keyboard). |
| **− OCT / + OCT** | Shifts the keyboard (and incoming MIDI notes) by whole octaves (octave 2 to 6, default 4). |

**Cables**

- Drag from a jack to another jack of the same type to connect them. An output goes to an input; if you start from an input the cable is oriented automatically.
- Several cables can leave one output, and several cables can reach the same input. Signals on the same input are summed.
- Double-click a cable to delete it. A cable is highlighted when the pointer is over it.
- **Colours:** red = audio, yellow = CV, green = gate.

**Knobs:** drag vertically to change a value (hold **Shift** for fine steps). The mouse wheel over a knob changes it too (wheel up = increase, Shift for fine steps). With the keyboard, **Tab** moves between knobs; **↑/→** and **↓/←** change the value, **Shift** makes the step finer, **Page Up/Down** make it larger, **Home/End** go to the minimum or maximum. Double-click a knob to reset it to its initial value. CUTOFF and TIME (MS) use a logarithmic scale.

**Modules:** drag by the title bar to move a module to another slot (or swap it with the one already there). The body of a module is not draggable, so a missed knob does not move the panel.

## How a subtractive synthesizer works

Subtractive synthesis starts from a sound that is rich in harmonics and *removes* part of it. The classic signal path has three stages:

```
 oscillator (VCO)  →  filter (VCF)  →  amplifier (VCA)  →  output
   generates the       removes            sets the
   raw waveform        harmonics          volume over time
```

**1. The oscillator (VCO).** It produces a periodic waveform whose frequency defines the pitch. The waveform defines the harmonic content:

- *Sawtooth*: all harmonics, bright and buzzy.
- *Square*: odd harmonics only, hollow.
- *Triangle*: odd harmonics that fall off quickly, soft.
- *Sine*: the fundamental only, pure.

In Oscillatorium each VCO has all four at once, with a level for each (see the VCO reference).

**2. The filter (VCF).** It attenuates part of the spectrum. A *low-pass* filter lets low frequencies through and attenuates the ones above the **cutoff**: lowering the cutoff makes the sound darker. *High-pass* does the opposite; *band-pass* keeps a band around the cutoff. **Resonance** boosts the region around the cutoff and gives the characteristic whistling or "wow" sound when the cutoff moves.

**3. The amplifier (VCA).** It sets the volume. Without a controller the VCA is either always open or always closed; connecting an envelope to it makes the sound start and stop with each note.

**Control signals.** The rest of the synth exists to *move* the parameters of those three stages over time. Parameters that can be controlled are the ones that have a **CV** (control voltage) input.

- **Envelope (ADSR).** Triggered by the gate, it produces a CV that goes through four stages: **Attack** (time to rise to the peak), **Decay** (time to fall to the sustain level), **Sustain** (level held while the key is down) and **Release** (time to fall to zero after the key is released). On the VCA it shapes the volume; on the filter cutoff it shapes the brightness.
- **LFO (low-frequency oscillator).** An oscillator slower than the audible range (here 0.1 to 20 Hz) used as a CV source. On the pitch it gives vibrato, on the cutoff a wah effect.
- **Gate.** A signal that is on while a key is held and off otherwise. It tells envelopes when to start and when to release.
- **Pitch CV.** The keyboard sends a CV that sets the oscillator pitch, with the **1 V/octave** standard: one unit of CV is one octave, so one semitone is 1/12.

**Why use cables.** In a modular system nothing is connected by default. Which envelope controls which parameter, how many oscillators feed a filter, whether the LFO modulates pitch or cutoff: it is all decided by the cables. This is also why a patch with no cables, or with a missing cable (for example a VCA without an envelope), is silent.

## Module reference

Ranges and defaults are those of the knobs in the interface.

### VCO 1, VCO 2 (oscillators)

| Control | Range | Default | Notes |
|---|---|---|---|
| SINE, TRI, SAW, SQR | 0 to 1 each | SAW 1, the others 0 | Level of each waveform. All four are generated together with the same pitch and phase. If the four levels add up to more than 1, they are divided by their sum, so the output never exceeds the level of a single full wave. |
| OCTAVE | −2 to +2 | 0 | Whole octaves. |
| DETUNE | −50 to +50 cents | 0 | Fine tuning. |
| MOD DEPTH (CENT) | 0 to 200 | 30 | Pitch change, in cents, per unit of CV at MOD CV. |

Jacks: **PITCH CV** (in, 1 V/octave), **MOD CV** (in, for vibrato), **SYNC IN** (in), **SYNC OUT** (out), **AUDIO OUT**.

**Pitch drift.** Each VCO has its own slow random detune, produced by a mean-reverting random walk updated every 0.3 s and smoothed: it stays within ±6 cents (typically about ±2). It is added to the oscillator's detune, is the same for all four waveforms of a VCO, and is not part of the saved controls. Its effect is audible mostly with two oscillators tuned close together (slow beating); on a single oscillator it is hardly noticeable. The **DRIFT ON/OFF** button in the top bar turns it off, and the choice is remembered in the browser. For exact pitch measurements, for example when tuning against a reference, turn it off.

**Hard sync.** A master oscillator restarts a slave oscillator at the beginning of each of its own cycles. Connect **SYNC OUT** of the master to **SYNC IN** of the slave and take the sound from the slave's **AUDIO OUT**. The pitch you hear is the master's; the slave's frequency (PITCH CV, OCTAVE, DETUNE, or a modulation such as an LFO) changes the timbre. If the slave has the same frequency as the master, sync has no audible effect. SYNC OUT carries a sawtooth ramp at the oscillator's own frequency; a cable that would close a sync loop (VCO 1 → VCO 2 → VCO 1) is refused.

**Implementation and limits.** The oscillator is an AudioWorklet (the same mechanism as LADDER 24): sawtooth and square use PolyBLEP anti-aliasing, the triangle is not band-limited, and at the sync reset the slave wave restarts without correction, so a slave far above the master can produce some aliasing. As for LADDER 24, the worklet is available only on pages served over HTTPS or from `localhost`. When `index.html` is opened from disk (`file://`) the VCO falls back to four standard oscillators with the same levels: the waveform mix works, the SYNC jacks do not appear and the "Oscillator sync" lesson is disabled. Patches saved before the waveform mix existed still load: their single waveform becomes the corresponding level at 1.

### NOISE

| Control | Range | Default |
|---|---|---|
| TYPE | WHITE, PINK | WHITE |
| LEVEL | 0 to 1 | 0.5 |

Jack: **NOISE OUT**. White noise has equal energy per frequency; pink noise has equal energy per octave and sounds darker.

### VCF (filter)

| Control | Range | Default | Notes |
|---|---|---|---|
| TYPE | LOWPASS, HIGHPASS, BANDPASS, LADDER 24 | LOWPASS | The first three are 12 dB/octave filters; LADDER 24 is a 24 dB/octave low-pass (see below). |
| CUTOFF | 20 to 12000 Hz | 1000 | Logarithmic scale. |
| RESONANCE | 0 to 20 | 1 | In LADDER 24 it is the feedback amount; self-oscillation starts at about 19 (maximum 20). |

Jacks: **AUDIO IN**, **CUTOFF CV** (in), **AUDIO OUT**. The CV input moves the cutoff by 2 octaves per unit of CV.

**LADDER 24.** A four-pole low-pass filter inspired by the Moog ladder: 24 dB per octave, resonance obtained by feedback, and a soft saturation at every stage. It is a software model, not a copy of the hardware, and I have not compared it with a real Moog by ear. What to expect from it:

- With RESONANCE at 0 the sound starts to dim well below the CUTOFF value (the −3 dB point is at roughly 0.4 times the cutoff), because four poles are in series. At the same CUTOFF it sounds darker than LOWPASS. The CUTOFF is the frequency at which the filter self-oscillates.
- Raising RESONANCE boosts the region around the cutoff and, as on the real filter, reduces the low frequencies. At the top of the knob the filter oscillates by itself at the cutoff frequency, with no input needed.
- Strong signals are saturated slightly, which adds harmonics.
- CUTOFF CV and the cutoff knob work as in the other types.
- It is implemented with an AudioWorklet. Browsers allow it only on pages served over HTTPS or from `localhost`; when `index.html` is opened from disk (`file://`) the LADDER 24 option does not appear and everything else works as usual. A patch that uses it loads as LOWPASS there.

### VCA (amplifier)

| Control | Range | Default |
|---|---|---|
| INITIAL GAIN | 0 to 1 | 0 |
| CV AMOUNT | 0 to 1 | 1 |

Gain = INITIAL GAIN + CV × CV AMOUNT, limited between 0 and 1. Jacks: **AUDIO IN**, **CV IN**, **AUDIO OUT**.

### ADSR 1, ADSR 2 (envelopes)

| Control | Range | Default |
|---|---|---|
| ATTACK | 0.001 to 3 s | 0.01 |
| DECAY | 0.01 to 3 s | 0.2 |
| SUSTAIN | 0 to 1 | 0.5 |
| RELEASE | 0.01 to 5 s | 0.5 |
| CURVE | EXP, LIN | EXP |

Jacks: **GATE IN**, **ENV OUT** (CV, 0 to 1).

**CURVE.** With **EXP** the stages follow the exponential curves of the capacitor circuits of analog envelopes; with **LIN** they are straight ramps (the behaviour of versions up to 1.13).
- *Attack*: the envelope charges towards a level above the peak (1.3) and is cut when it reaches 1 after exactly ATTACK seconds: it rises fast at first and slows near the top.
- *Decay* and *release*: the level approaches its target (SUSTAIN, or 0) exponentially, with a time constant of one quarter of the set time, so after DECAY or RELEASE seconds about 98 % of the distance has been covered. The remaining 2 % is not cut: the tail goes on getting smaller. On a loud note, the last part of a long release is therefore nearly inaudible, and a release set to 2 s sounds shorter than a linear one of 2 s.
- The envelope can be retriggered during a stage: it starts again from its current level, without a jump.
- Patches saved before version 1.14 have no CURVE and load with EXP, so their envelopes sound a little different; set CURVE to LIN on the ADSR modules to get the old shape back.

### LFO

| Control | Range | Default |
|---|---|---|
| WAVE | SINE, TRI, SQ, SAW | SINE |
| RATE (HZ) | 0.1 to 20 Hz | 2 |
| AMOUNT | 0 to 5 | 1 |

Jacks: **AMOUNT CV** (in), **LFO OUT** (CV). The CV on AMOUNT CV is added to the AMOUNT knob: with AMOUNT at 0 the depth of the LFO follows the incoming CV (for example the modulation wheel, which gives vibrato under hand control).

### ATT/OFFSET (attenuator and offset)

Two identical channels, A and B. Each channel computes *output = input × LEVEL + OFFSET*.

| Control | Range | Default |
|---|---|---|
| LEVEL A, LEVEL B | −1 to +1 | 1 |
| OFFSET A, OFFSET B | −1 to +1 | 0 |

A negative LEVEL inverts the CV. With nothing connected to the input, the channel outputs only the OFFSET, which gives a fixed CV. Jacks: **IN A**, **OUT A**, **IN B**, **OUT B**.

### DELAY

| Control | Range | Default |
|---|---|---|
| TIME (MS) | 10 to 1000 ms | 300 |
| FEEDBACK | 0 to 0.95 | 0.4 |
| MIX | 0 to 1 | 0.3 |

Repeats pass through a 4 kHz low-pass filter, so each repeat is darker than the previous one. Jacks: **AUDIO IN**, **AUDIO OUT**.

### KEYBOARD

Sends the pitch of the held key and the gate, plus the modulation wheel. Jacks: **PITCH CV** (out), **MOD CV** (out), **GATE OUT**.

| Control | Range | Default |
|---|---|---|
| MOD WHEEL | 0 to 1 | 0 |
| GLIDE (S) | 0 to 1.5 s | 0 |
| NOTE PRIORITY | LAST, LOW, HIGH | LAST |

**MOD WHEEL** is a constant CV from 0 to 1 on the MOD CV jack. It is a knob on the panel, mirrored by the MOD wheel next to the keyboard, and is also driven by the modulation wheel (CC 1) of a MIDI keyboard. Useful destinations: **CUTOFF CV** of the VCF (at 1 the cutoff rises by two octaves), **AMOUNT CV** of the LFO (vibrato whose depth you control), the CV input of ATT/OFFSET to scale it. Like a physical mod wheel it does not spring back; use a double click to reset it to 0.

**GLIDE (S)** is the portamento: the time the pitch takes to slide from one note to the next (0 = off, each note starts at once). The slide is linear in pitch, so it lasts the same time whatever the interval. As on a Minimoog, the slide always starts from the previous note, even if that key has already been released, so the first note after a pause also slides from the last one played. It acts on the PITCH CV of the KEYBOARD only: the ARPEGGIATOR and the SEQUENCER do not glide. Pitch bend does not interrupt a glide.

**NOTE PRIORITY** decides which key sounds when several are held, as the output is monophonic:
- **LAST**: the last key pressed (each new key retriggers the envelope).
- **LOW**: the lowest held key. A key lower than all the held ones takes over and retriggers the envelope; a key higher than the lowest one is ignored (no new sound, no retrigger).
- **HIGH**: the same, with the highest key.

When the sounding key is released while others are held, the pitch passes to the one that wins by priority, without retriggering the envelope (legato); releasing a key that was not sounding changes nothing. The priority applies to the computer keyboard, the on-screen keyboard, touch and MIDI. The ARPEGGIATOR always uses all the held keys; the SEQUENCER transposition follows the sounding key. The default is LAST, as in the previous versions; I believe the Minimoog Model D uses low-note priority, but I have not verified it. The gate can be connected to several inputs at once.

### MIXER

Four audio inputs, each with its own level, summed into one output.

| Control | Range | Default |
|---|---|---|
| LEVEL 1 to LEVEL 4 | 0 to 1 | 0.7 |

Jacks: **IN 1** to **IN 4**, **AUDIO OUT**. The sum is not normalised: with several inputs at full level the signal can exceed 1 and is only limited by the compressor in OUTPUT, which may distort it. Lower the levels if that happens.

### ARPEGGIATOR

Plays the keys you hold one after another in a repeating pattern. It reads the held keys directly from the keyboard (on-screen, computer or MIDI) without a cable, and has its own output jacks: **PITCH CV** and **GATE OUT**. To use it, connect them to the VCO pitch input and to the gate input of an envelope, in place of the KEYBOARD cables (two cables on one input are summed).

| Control | Range | Default |
|---|---|---|
| PATTERN | UP, DOWN, UP/DOWN, PLAYED | UP |
| RATE | 1/4, 1/8, 1/16 | 1/8 |
| HOLD | OFF, ON | OFF |
| TEMPO (BPM) | 40 to 240 | 120 |
| OCTAVES | 1 to 3 | 1 |
| GATE LEN | 0.1 to 0.95 | 0.5 |

- PLAYED repeats the notes in the order they were pressed.
- With HOLD ON the notes stay in the pattern after the keys are released, and new keys are added; switching HOLD to OFF clears them. This is the way to arpeggiate with the mouse, which can press only one key at a time.
- The output is monophonic: one note at a time.
- The − OCT / + OCT buttons and pitch bend also apply to the arpeggiator.
- Timing uses JavaScript timers. In a background tab browsers throttle timers, so the tempo may become irregular while the tab is hidden.

### SEQUENCER

A 16-step sequencer with its own clock. Each step has a **pitch** (the bar: drag it up or down; the thin line marks C4; the range is C3 to C6, i.e. −12 to +24 semitones) and a **gate** (the lamp under the bar: off = the step is a rest). While you move the pointer over a bar the title shows the step and its note name. The mouse wheel over a bar changes the pitch by a semitone (Shift: an octave), the arrow keys do the same on a focused bar, and a double click resets the step to C4.

| Control | Range | Default |
|---|---|---|
| RUN / STOP | button | stopped |
| TEMPO (BPM) | 40 to 240 | 120 |
| STEPS | 1 to 16 | 16 |
| GATE LEN | 0.1 to 0.95 | 0.5 |
| RATE | 1/4, 1/8, 1/16 | 1/16 |
| KEY TRANSPOSE | ON, OFF | ON |

Jacks: **PITCH CV** (out), **GATE OUT**. Connect them to the VCO pitch input and to the gate input of an envelope, in place of the KEYBOARD cables (two cables on one input are summed).

- **RUN** always starts from step 1. The sequencer is stopped when the program starts or a patch is loaded, even if it was running when the patch was saved.
- With **KEY TRANSPOSE** ON, the last key pressed on the keyboard (screen, computer or MIDI) transposes the whole pattern by its distance from C4. It stays in effect after the key is released. The − OCT / + OCT buttons and pitch bend also apply.
- Steps beyond **STEPS** are dimmed and skipped.
- The pitches and gates of all 16 steps are saved with the patch.
- The module is wide (two slots) and cannot be moved; it is fixed at the left of the third row.
- Like the arpeggiator, the clock uses JavaScript timers, which browsers slow down in a background tab.

### OUTPUT

| Control | Range | Default |
|---|---|---|
| VOLUME | 0 to 1 | 0.7 |

Jack: **AUDIO IN**. The **SIGNAL** LED lights when the output level exceeds about −66 dBFS.

## Tablets and touch screens

The interface has a fixed size of about 1280 × 1200 px. It is scaled with a single factor, never above 1 and never below 0.35, recalculated when the window or the orientation changes. With a mouse the factor depends on the width only; on touch screens (browsers reporting a coarse pointer) it also depends on the height, so the whole instrument is visible without scrolling. For example, on a screen of 1480 × 920 px the factor is about 0.76, with knobs of about 24 px.

- Cables are drawn by dragging from jack to jack. On touch screens the touch area of a jack is larger than the jack itself, so releasing a little beside the target is enough.
- On touch screens the page does not scroll or zoom while you operate the instrument, because the whole interface is in view.
- **FULL** switches the browser to full screen (not offered where the browser does not support it). The installed app (see *Installing as an app*) has no address bar and gains more height; its manifest asks for landscape orientation, and an app installed with an older version must be reinstalled for that setting to apply.
- Phones: the instrument is not designed for them. The factor would be about 0.3 to 0.5 and the jacks too small to be reached reliably.
- Not verified: behavior on real devices (touch response, system gestures, iPadOS Safari, Android browsers). The tests use Chromium with emulated touch.

## Presets

| Preset | Description |
|---|---|
| BASIC SYNTH | KEYBOARD → VCO 1 → VCF → VCA → OUTPUT, with ADSR 1 on the VCA. |
| INIT PATCH | No cables, all controls at their initial values. |
| LFO FILTER MOD | BASIC SYNTH with the LFO on the filter cutoff (wah). |
| VIBRATO | BASIC SYNTH with the LFO on the VCO pitch (RATE 5.5 Hz). |
| DUAL VCO | Two oscillators, VCO 2 detuned by 8 cents, balanced in the MIXER and sent to the filter. |
| FILTER ENVELOPE | ADSR 2 → ATT/OFFSET → VCF cutoff: the filter opens and closes on each note. |
| NOISE + DELAY | Noise through a band-pass filter, short envelope, then delay: a percussive sound with echo. |
| MOOG BASS | Two oscillators an octave down (saw and detuned square) through the MIXER, LADDER 24 filter opened by an envelope, a short bass note. |
| SEQUENCE | SEQUENCER (16 steps, a bass pattern with two rests, 118 BPM, 1/16) driving VCO 1 and ADSR 1, then filter, VCA and delay. Press RUN on the SEQUENCER. |
| SYNC LEAD | VCO 1 (master) syncs VCO 2 (slave, one octave up); an LFO at 0.3 Hz sweeps the slave's pitch, so the timbre changes slowly while the note stays the same. Without the worklet (`file://`) the slave is heard without sync. |
| MULTI WAVE | VCO 1 with SAW 0.7 and SQR 0.5, VCO 2 with TRI 0.8 and SINE 0.6 an octave down and 6 cents sharp, through the MIXER. |
| ARPEGGIO | ARPEGGIATOR (UP/DOWN, 1/16, 2 octaves, HOLD ON) driving VCO 1 and ADSR 1, with a short envelope and delay. |

## Saving and loading patches

- **SAVE** downloads the whole state of the rack as `oscillatorium-patch.json`: cables, the value of every knob and selector, and the position of every module.
- **LOAD** reads such a file and replaces the current patch. If the file is not a valid patch, nothing is changed and a message is shown. Modules, jacks and controls that the file mentions but the synth does not have are ignored. The preset menu shows **CUSTOM PATCH** after a load.
- **Autosave.** The patch is also stored automatically in the browser (`localStorage`) a moment after every change, and is restored the next time you press START SYNTH. **RESET PATCH** returns to BASIC SYNTH. The autosave belongs to the browser profile and to the page address: it is not shared between browsers or computers (use SAVE for that), and it is lost if you clear the site data.

The file is plain JSON and contains no audio:

```json
{
  "format": "oscillatorium-patch",
  "version": 1,
  "cables": [["kbd1", "pitchOut", "vco1", "cvPitch"]],
  "controls": { "vco1": { "WAVEFORM": "sawtooth", "SINE": 0, "TRI": 0, "SAW": 1, "SQR": 0, "OCTAVE": 0 } },
  "slots": ["vco1", "vco2", "noise1"]
}
```

(`slots` lists the 21 rack positions, left to right and top to bottom; `null` is an empty slot. Both lists are shortened here.)

## Keyboard

The computer keys are mapped by physical position, so they work with any keyboard layout. The home row plays the white keys and the row above the black keys, starting from C:

```
 W E   T Y U   O P
A S D F G H J K L ; '
```

That is C, C♯, D, D♯, E, F, F♯, G, G♯, A, A♯, B, C, C♯, D, D♯, E, F (18 notes). The on-screen keyboard spans two octaves. The **− OCT / + OCT** buttons shift both by octaves.

Keys are ignored while a text field or a drop-down menu has focus, and when Ctrl, Alt or Cmd is held.

### Pitch and modulation wheels

Two wheels sit in the wooden block to the left of the keys:

- **PITCH** bends the pitch by up to ±2 semitones (the same range as a MIDI pitch wheel). Drag it up or down; it springs back to the centre when released.
- **MOD** sets the modulation wheel, a CV from 0 to 1 available on the **MOD CV** jack of the KEYBOARD module (see the KEYBOARD section). It stays where you leave it. Besides dragging, the mouse wheel and the arrow keys (after Tab) move it, and a double click resets it to 0.

The MOD wheel and the **MOD WHEEL** knob of the KEYBOARD module are the same control: moving one moves the other, and so does the modulation wheel of a MIDI keyboard. The PITCH wheel follows a MIDI pitch wheel too. Both wheels work through the arpeggiator.

## MIDI keyboard

Press **ENABLE MIDI** (available after START SYNTH) and allow MIDI access in the browser. A device menu and a channel menu appear in the keyboard bar. The choice is remembered, and MIDI is re-enabled automatically the next time.

| Message | Effect |
|---|---|
| Note on / note off | Plays the note. Note 60 (middle C) is the virtual keyboard's C4. The **− OCT / + OCT** buttons transpose incoming notes too. |
| Pitch bend | ±2 semitones, added to the PITCH CV of KEYBOARD. |
| Modulation wheel (CC 1) | Sets the MOD WHEEL knob of KEYBOARD (0 to 1). |
| All Notes Off, All Sound Off | Releases the held notes. |

Everything else is ignored, including **velocity**, the sustain pedal and system messages. The synth is monophonic like the rest of the keyboard: which note sounds when several are held depends on NOTE PRIORITY (LAST by default), and releasing the sounding note passes to the next one by priority.

- **Device:** *All inputs* or one input. **Channel:** *Omni* or 1 to 16.
- If the selected device is unplugged, held notes are released and the menu returns to *All inputs*.
- Web MIDI is available in Chromium-based browsers (Chrome, Edge) and, with a permission prompt, in recent Firefox. As far as I know Safari does not support it. Some browsers only allow it on pages served over HTTPS or from `localhost` or a local file.
- It was tested with a simulated MIDI device, not yet with physical hardware.

## Technical notes

- Pitch CV: 1200 cents per unit (1 V/octave). VCF cutoff CV: 2400 cents per unit.
- Each VCA gain is limited between 0 and 1 by a waveshaper.
- Noise is generated into 2-second looping buffers; pink noise uses the Paul Kellet filter approximation.
- Cables are drawn in an SVG layer above the modules and are hit-tested geometrically (7 px tolerance).
- Layout is fixed at 1280 px wide; the page scrolls horizontally on narrower windows.
- Pitch bend is applied as an offset to the keyboard's pitch CV (in semitones divided by 12), smoothed with a 10 ms time constant.

## Files

| File | Content |
|---|---|
| `index.html` | Page structure. |
| `style.css` | Styles. |
| `app.js` | Audio engine, modules, cables, presets and tutorial. |
| `LICENSE` | GNU General Public License, version 3. |
| `README.md` | This file. |

## License

Oscillatorium is free software, licensed under the **GNU General Public License, version 3** (see `LICENSE`). You may use, study, modify and redistribute it under the terms of that license. It comes with no warranty.

---

Officina degli Enigmi – Copyright © 2026 by Alessandro Valli
