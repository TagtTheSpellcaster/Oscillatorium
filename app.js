/**
 * OSCILLATORIUM - Virtual modular synthesizer (Web Audio engine & interface)
 * Version 1.22
 *
 * Officina degli Enigmi - Copyright © 2026 by Alessandro Valli
 *
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * This program is free software: you can redistribute it and/or modify it under the terms of
 * the GNU General Public License version 3 as published by the Free Software Foundation.
 * This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU General Public License for more details: <https://www.gnu.org/licenses/>.
 */

document.addEventListener('DOMContentLoaded', () => {

    // ==========================================================================
    // 1. STATE & GLOBAL CONFIG
    // ==========================================================================
    const CONFIG = {
        jackTypes: {
            AUDIO_IN: 'AUDIO_IN',
            AUDIO_OUT: 'AUDIO_OUT',
            CV_IN: 'CV_IN',
            CV_OUT: 'CV_OUT',
            GATE_IN: 'GATE_IN',
            GATE_OUT: 'GATE_OUT'
        },
        cableColors: {
            AUDIO: '#e74c3c', // Red
            CV: '#f1c40f',    // Yellow
            GATE: '#2ecc71'   // Green
        }
    };

    // Integrated tutorial state (see section 8b)
    const TUT = {
        open: false, lesson: null, intro: false, step: 0, busy: false, noteSeen: false,
        completed: new Set(), hintPatches: new Set(), placed: false, raf: 0,
        el: null, body: null, btn: null, tip: null, tipFor: null
    };

    // On-screen wheels beside the keyboard (created by initWheels, null until then)
    const wheels = { pitch: null, mod: null };

    const state = {
        audioCtx: null,
        isStarted: false,
        scale: 1, // factor applied to the whole interface so that it fits the screen (see fitToScreen)
        drift: true, // slow random pitch drift of the VCOs (DRIFT button; kept in localStorage, not in patches)
        muted: false, // output muted with the MUTE button (not part of a saved patch)
        octaveOffset: 0, // Keyboard base octave (0 = C4)
        modules: {},
        patches: [], // List of active connections
        dragCable: null, // Cable being dragged
        dragModule: null, // Module being dragged
        slots: [], // module id in each rack slot (null = empty)
        activeNotes: new Set()
    };

    // Physical PC key -> semitones from C, by event.code (physical key position,
    // independent of the layout). Semicolon and Quote are the position of ò and à on an Italian keyboard.
    const KEYMAP = {
        KeyA: 0,  KeyW: 1,  KeyS: 2,  KeyE: 3,  KeyD: 4,  KeyF: 5,  KeyT: 6,
        KeyG: 7,  KeyY: 8,  KeyH: 9,  KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13,
        KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17
    };

    // ==========================================================================
    // 2. AUDIO ENGINE & NODES
    // ==========================================================================
    function initAudioContext() {
        if (!state.audioCtx) {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            state.audioCtx = new AudioContextClass();
        }
        if (state.audioCtx.state === 'suspended') {
            state.audioCtx.resume();
        }
    }

    // --- AUDIOWORKLET PROCESSORS: LADDER FILTER AND VCO ---
    // A 4-pole (24 dB/octave) low-pass ladder filter with resonance feedback and a tanh saturation at
    // the input of every stage. The four one-pole stages are trapezoidal (TPT) integrators, so the
    // cutoff is accurate right up to high frequencies; the feedback loop is solved with a linear
    // prediction and the saturation is applied to the stages. Resonance k: 0..4, self-oscillation near 4.
    // The processors' code is loaded through a Blob URL, so no extra file is needed.
    // The VCO processor follows the ladder filter further down in the same source.
    const LADDER_PROCESSOR = 'oscillatorium-ladder';
    const VCO_PROCESSOR = 'oscillatorium-vco';
    const LADDER_WORKLET_SRC = `
    class OscillatoriumLadder extends AudioWorkletProcessor {
        static get parameterDescriptors() {
            return [
                { name: 'cutoff', defaultValue: 1000, minValue: 10, maxValue: 24000, automationRate: 'a-rate' },
                { name: 'detune', defaultValue: 0, minValue: -48000, maxValue: 48000, automationRate: 'a-rate' },
                { name: 'resonance', defaultValue: 0.2, minValue: 0, maxValue: 4.5, automationRate: 'k-rate' }
            ];
        }
        constructor() {
            super();
            this.s0 = 0; this.s1 = 0; this.s2 = 0; this.s3 = 0;
        }
        process(inputs, outputs, parameters) {
            const output = outputs[0];
            if (!output || !output.length) return true;
            const out = output[0];
            const input = inputs[0];
            const inp = input && input.length ? input[0] : null;
            const cutoff = parameters.cutoff, detune = parameters.detune;
            const k = parameters.resonance[0];
            const aRate = cutoff.length > 1 || detune.length > 1;
            const maxF = 0.45 * sampleRate;
            const DRIVE = 1.0, INV = 1 / DRIVE;
            let s0 = this.s0, s1 = this.s1, s2 = this.s2, s3 = this.s3;
            let G = 0, G2 = 0, G4 = 0, H = 0;
            for (let i = 0; i < out.length; i++) {
                if (i === 0 || aRate) {
                    let fc = cutoff[cutoff.length > 1 ? i : 0] * Math.pow(2, detune[detune.length > 1 ? i : 0] / 1200);
                    if (fc > maxF) fc = maxF; else if (fc < 10) fc = 10;
                    const g = Math.tan(Math.PI * fc / sampleRate);
                    G = g / (1 + g); G2 = G * G; G4 = G2 * G2; H = 1 - G;
                }
                const x = inp ? inp[i] : 0;
                // Feedback: y4 for the linear loop (delay-free), then u = x - k * y4
                const S = H * (G2 * G * s0 + G2 * s1 + G * s2 + s3);
                const y4lin = (G4 * x + S) / (1 + k * G4);
                const u = x - k * y4lin;
                let v = Math.tanh(DRIVE * u) * INV;
                const y1 = G * v + H * s0; s0 = 2 * y1 - s0;
                v = Math.tanh(DRIVE * y1) * INV;
                const y2 = G * v + H * s1; s1 = 2 * y2 - s1;
                v = Math.tanh(DRIVE * y2) * INV;
                const y3 = G * v + H * s2; s2 = 2 * y3 - s2;
                v = Math.tanh(DRIVE * y3) * INV;
                const y4 = G * v + H * s3; s3 = 2 * y4 - s3;
                if (y4 !== y4 || y4 > 1e6 || y4 < -1e6) { s0 = s1 = s2 = s3 = 0; out[i] = 0; } else out[i] = y4;
            }
            this.s0 = s0; this.s1 = s1; this.s2 = s2; this.s3 = s3;
            return true;
        }
    }
    registerProcessor('${LADDER_PROCESSOR}', OscillatoriumLadder);

    // Oscillator with four waveforms at once (levels) and hard sync.
    // Input 0: SYNC IN (the saw ramp of another oscillator). Outputs: 0 = audio, 1 = SYNC OUT (naive saw ramp).
    function polyBlep(t, dt) {
        if (t < dt) { t /= dt; return t + t - t * t - 1; }
        if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
        return 0;
    }
    class OscillatoriumVCO extends AudioWorkletProcessor {
        static get parameterDescriptors() {
            return [
                { name: 'frequency', defaultValue: 261.63, minValue: 0.01, maxValue: 20000, automationRate: 'k-rate' },
                { name: 'detune', defaultValue: 0, minValue: -48000, maxValue: 48000, automationRate: 'a-rate' },
                { name: 'sine', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
                { name: 'tri', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
                { name: 'saw', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
                { name: 'sqr', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
                // Width of the pulse (fraction of the cycle at +1); 0.5 = square. The PWM CV input is summed to it.
                { name: 'pw', defaultValue: 0.5, minValue: -2, maxValue: 3, automationRate: 'a-rate' }
            ];
        }
        constructor() {
            super();
            this.phase = 0;
            this.lastSync = 0;
        }
        process(inputs, outputs, parameters) {
            const outA = outputs[0] && outputs[0][0];
            if (!outA) return true;
            const outS = outputs[1] && outputs[1][0];
            const sIn = inputs[0] && inputs[0].length ? inputs[0][0] : null;
            const base = parameters.frequency[0], det = parameters.detune;
            const lSin = parameters.sine[0], lTri = parameters.tri[0], lSaw = parameters.saw[0], lSqr = parameters.sqr[0];
            const sum = lSin + lTri + lSaw + lSqr;
            const norm = sum > 1 ? 1 / sum : 1;  // several waveforms at full level are scaled down together
            const detA = det.length > 1;
            const pwP = parameters.pw, pwA = pwP.length > 1;
            let ph = this.phase, last = this.lastSync;
            for (let i = 0; i < outA.length; i++) {
                let inc = base * Math.pow(2, det[detA ? i : 0] / 1200) / sampleRate;
                if (!(inc > 0)) inc = 0; else if (inc > 0.49) inc = 0.49;
                if (sIn) {
                    const s = sIn[i];
                    if (s - last < -1) {
                        // The master has wrapped: restart the phase, with the sub-sample position of the wrap
                        const slope = (s + 1) + (1 - last);
                        ph = (slope > 0 ? (s + 1) / slope : 0) * inc;
                    }
                    last = s;
                }
                let v = 0;
                if (lSin > 0) v += lSin * Math.sin(6.283185307179586 * ph);
                if (lTri > 0) v += lTri * (1 - 4 * Math.abs(ph - 0.5));
                if (lSaw > 0) v += lSaw * (2 * ph - 1 - polyBlep(ph, inc));
                if (lSqr > 0) {
                    // Pulse of width w (PolyBLEP on both edges). The mean value (2w - 1) is removed, as an analog
                    // AC-coupled output does, and the result is scaled so that its peak stays at 1; w = 0.5 is the square.
                    let w = pwP[pwA ? i : 0];
                    w = w < 0.05 ? 0.05 : (w > 0.95 ? 0.95 : w);
                    let p2 = ph + (1 - w); if (p2 >= 1) p2 -= 1;
                    const raw = (ph < w ? 1 : -1) + polyBlep(ph, inc) - polyBlep(p2, inc);
                    v += lSqr * (raw - (2 * w - 1)) / (2 * (w > 0.5 ? w : 1 - w));
                }
                outA[i] = v * norm;
                if (outS) outS[i] = 2 * ph - 1;
                ph += inc;
                if (ph >= 1) ph -= 1;
            }
            this.phase = ph; this.lastSync = last;
            return true;
        }
    }
    registerProcessor('${VCO_PROCESSOR}', OscillatoriumVCO);
    `;

    // Loads the processor into the AudioContext. If the browser has no AudioWorklet (or loading fails)
    // the LADDER option simply does not appear in the VCF.
    async function loadLadderWorklet() {
        state.ladderReady = false;
        try {
            if (!state.audioCtx || !state.audioCtx.audioWorklet || typeof AudioWorkletNode === 'undefined') return;
            const url = URL.createObjectURL(new Blob([LADDER_WORKLET_SRC], { type: 'text/javascript' }));
            try {
                await state.audioCtx.audioWorklet.addModule(url);
                state.ladderReady = true;
            } finally {
                URL.revokeObjectURL(url);
            }
        } catch (e) {
            console.warn('Ladder filter not available:', e);
        }
    }

    // ==========================================================================
    // 3. MODULE CLASSES
    // ==========================================================================

    class BaseModule {
        constructor(id, title, x, y) {
            this.id = id;
            this.title = title;
            this.x = x;
            this.y = y;
            this.jacks = {};
            this.element = null;
            // Adjustable controls of the module (knobs and selects), by label:
            // { kind, get(), set(value), reset() }. Used by presets, patch load/save and the tutorial.
            this.controls = {};
        }

        resetControls() {
            Object.values(this.controls).forEach(c => c.reset());
        }

        setControl(label, value) {
            if (this.controls[label]) this.controls[label].set(value);
        }

        // A choice among a few options shown as a row of buttons instead of a drop-down menu.
        // The <select> stays in the page (hidden) as the holder of the value: controls, patches and
        // autosave keep using it, the buttons only show and change it.
        segmented(select, label) {
            const wrap = document.createElement('div');
            wrap.className = 'seg';
            wrap.setAttribute('role', 'radiogroup');
            if (label) wrap.setAttribute('aria-label', label);
            select.hidden = true;
            wrap.appendChild(select);
            const opts = [...select.options];
            if (opts.reduce((n, o) => n + o.text.length, 0) > 24) wrap.classList.add('seg-wide');
            const buttons = opts.map(o => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'seg-btn';
                b.textContent = o.text;
                b.dataset.value = o.value;
                b.setAttribute('role', 'radio');
                b.addEventListener('click', () => {
                    if (select.value !== o.value) {
                        select.value = o.value;
                        select.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                    b.blur(); // the physical keyboard plays notes again at once
                });
                wrap.appendChild(b);
                return b;
            });
            const refresh = () => buttons.forEach(b => {
                const on = b.dataset.value === select.value;
                b.classList.toggle('active', on);
                b.setAttribute('aria-checked', String(on));
            });
            select.addEventListener('change', refresh);
            select.addEventListener('segsync', refresh);
            refresh();
            return wrap;
        }

        registerSelectControl(label, select, defaultValue, apply) {
            const set = (v) => {
                if (![...select.options].some(o => o.value === v)) return; // value not offered by this select
                select.value = v;
                select.dispatchEvent(new Event('segsync')); // refreshes the buttons that stand for this select
                apply(v);
            };
            this.controls[label] = { kind: 'select', get: () => select.value, set, reset: () => set(defaultValue) };
        }

        renderBase(width = 150) {
            const panel = document.createElement('div');
            panel.className = 'module-panel';
            panel.id = `module-${this.id}`;
            panel.style.left = `${this.x}px`;
            panel.style.top = `${this.y}px`;
            panel.style.width = `${width}px`;

            const header = document.createElement('div');
            header.className = 'module-header';
            header.innerHTML = `<div class="module-title">${this.title}</div>`;
            panel.appendChild(header);

            this.element = panel;
            return panel;
        }

        // Merges all the jack rows of the panel into one (saves height)
        mergeJackRows() {
            if (!this.element) return;
            const rows = [...this.element.querySelectorAll('.jacks-row')];
            if (rows.length < 2) return;
            rows.slice(1).forEach(r => {
                while (r.firstChild) rows[0].appendChild(r.firstChild);
                r.remove();
            });
        }

        registerJack(id, label, type, audioNode, param = null) {
            this.jacks[id] = {
                id,
                label,
                type,
                audioNode,
                param, // If present, an AudioParam used for CV
                moduleId: this.id,
                element: null
            };
        }

        createJackElement(jackId) {
            const jackData = this.jacks[jackId];
            const wrapper = document.createElement('div');
            wrapper.className = 'jack-wrapper';

            const el = document.createElement('div');
            el.className = `jack jack-${jackData.type.toLowerCase()}`;
            el.dataset.moduleId = this.id;
            el.dataset.jackId = jackId;
            el.innerHTML = '<div class="jack-hole"></div>';

            const label = document.createElement('span');
            label.className = 'jack-label';
            label.innerText = jackData.label;

            wrapper.appendChild(el);
            wrapper.appendChild(label);

            jackData.element = el;
            return wrapper;
        }

        // taper: 'linear' (default) or 'log' (exponential, requires min > 0).
        // With 'log' the knob travel is proportional to the frequency ratio, not to the difference.
        createKnobElement(label, min, max, value, step, onChange, taper = 'linear') {
            const group = document.createElement('div');
            group.className = 'control-group';

            const ctrlLabel = document.createElement('span');
            ctrlLabel.className = 'control-label';
            ctrlLabel.innerText = label;

            const knobContainer = document.createElement('div');
            knobContainer.className = 'knob-container';

            const knobBody = document.createElement('div');
            knobBody.className = 'knob-body';

            const valDisplay = document.createElement('span');
            valDisplay.className = 'value-display';
            valDisplay.innerText = value;

            knobContainer.appendChild(knobBody);
            group.appendChild(ctrlLabel);
            group.appendChild(knobContainer);
            group.appendChild(valDisplay);

            // Knob interaction logic
            let currentValue = value;

            // Conversion value <-> normalized knob position (0-1)
            const isLog = taper === 'log' && min > 0;
            const toNorm = (v) => isLog ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
            const fromNorm = (n) => isLog ? min * Math.pow(max / min, n) : min + n * (max - min);

            const updateKnobUI = (val) => {
                const norm = toNorm(val);
                const deg = -135 + norm * 270;
                knobBody.style.transform = `rotate(${deg}deg)`;
                valDisplay.innerText = Number.isInteger(step) ? val : val.toFixed(2);
            };

            updateKnobUI(currentValue);

            let startY = 0;
            let startVal = 0;

            const onPointerDown = (e) => {
                startY = e.clientY;
                startVal = currentValue;
                document.addEventListener('pointermove', onPointerMove);
                document.addEventListener('pointerup', onPointerUp);
                document.addEventListener('pointercancel', onPointerUp);
            };

            const onPointerMove = (e) => {
                const deltaY = startY - e.clientY;
                const sensitivity = e.shiftKey ? 0.001 : 0.005; // Shift for fine adjustment
                // The normalized position is moved: for a linear taper this equals the previous calculation
                const norm = Math.max(0, Math.min(1, toNorm(startVal) + deltaY * sensitivity));
                let newVal = Math.max(min, Math.min(max, fromNorm(norm)));
                
                // Snap to step
                if (step >= 1) {
                    newVal = Math.round(newVal / step) * step;
                }

                currentValue = newVal;
                updateKnobUI(currentValue);
                onChange(currentValue);
            };

            const onPointerUp = () => {
                document.removeEventListener('pointermove', onPointerMove);
                document.removeEventListener('pointerup', onPointerUp);
                document.removeEventListener('pointercancel', onPointerUp);
            };

            knobContainer.addEventListener('pointerdown', onPointerDown);

            const setValue = (v) => {
                currentValue = Math.max(min, Math.min(max, v));
                updateKnobUI(currentValue);
                knobContainer.setAttribute('aria-valuenow', String(currentValue));
                onChange(currentValue);
            };

            // Mouse wheel and keyboard: one notch / key press moves the knob by `frac` of its travel
            // (a fifth of that with Shift). Knobs with integer steps move by at least one step.
            const nudge = (dir, frac, fine) => {
                const f = fine ? frac / 5 : frac;
                let v;
                if (step >= 1) {
                    const inc = Math.max(step, Math.round((max - min) * f / step) * step);
                    v = currentValue + dir * inc;
                } else {
                    v = fromNorm(Math.max(0, Math.min(1, toNorm(currentValue) + dir * f)));
                }
                if (step >= 1) v = Math.round(v / step) * step;
                setValue(v);
                if (typeof scheduleAutosave === 'function') scheduleAutosave();
            };

            knobContainer.tabIndex = 0;
            knobContainer.setAttribute('role', 'slider');
            knobContainer.setAttribute('aria-label', label);
            knobContainer.setAttribute('aria-valuemin', String(min));
            knobContainer.setAttribute('aria-valuemax', String(max));
            knobContainer.setAttribute('aria-valuenow', String(currentValue));

            // Wheel up = increase. preventDefault stops the page from scrolling while the pointer is over a knob.
            knobContainer.addEventListener('wheel', (e) => {
                e.preventDefault();
                if (e.deltaY === 0) return;
                nudge(e.deltaY < 0 ? 1 : -1, 0.03, e.shiftKey);
            }, { passive: false });

            knobContainer.addEventListener('keydown', (e) => {
                let handled = true;
                switch (e.key) {
                    case 'ArrowUp': case 'ArrowRight': nudge(1, 0.02, e.shiftKey); break;
                    case 'ArrowDown': case 'ArrowLeft': nudge(-1, 0.02, e.shiftKey); break;
                    case 'PageUp': nudge(1, 0.1, false); break;
                    case 'PageDown': nudge(-1, 0.1, false); break;
                    case 'Home': setValue(min); if (typeof scheduleAutosave === 'function') scheduleAutosave(); break;
                    case 'End': setValue(max); if (typeof scheduleAutosave === 'function') scheduleAutosave(); break;
                    default: handled = false;
                }
                if (handled) e.preventDefault();
            });
            this.controls[label] = { kind: 'knob', get: () => currentValue, set: setValue, reset: () => setValue(value) };

            // Reset on double click
            knobContainer.addEventListener('dblclick', () => setValue(value));

            return group;
        }
    }

    // --- 1. VCO MODULE ---
    class VCOModule extends BaseModule {
        // opts.lo: the oscillator has a LOW range (LFO use) and a CV output; only VCO 3 has it
        constructor(id, x, y, title = 'VCO', opts = {}) {
            super(id, title, x, y);

            this.hasLo = !!opts.lo;
            this.lo = false;      // LOW range selected
            this.detuneCents = 0; // value of the DETUNE knob
            this.baseOctave = 0;
            this.levels = { sine: 0, tri: 0, saw: 1, sqr: 0 }; // level of each waveform (0..1)
            // Worklet oscillator when available (several waveforms at once + hard sync); otherwise four
            // native oscillators mixed together (the same waveforms and levels, but no sync)
            this.hasSync = !!state.ladderReady;

            // Frequency modulator (CV In converter)
            this.cvGain = state.audioCtx.createGain();
            this.cvGain.gain.value = 1200; // 1V/Octave -> 1200 cents/V

            // Modulation input (vibrato, slow FM, pitch envelope), separate from PITCH CV.
            // PITCH CV stays 1V/octave (1200 cents per unit) for the keyboard; MOD CV has an
            // adjustable depth in cents per unit of CV (MOD DEPTH knob).
            this.modGain = state.audioCtx.createGain();
            this.modGain.gain.value = 30; // ±30 cents with an input signal of amplitude 1

            this.outputGain = state.audioCtx.createGain();
            this.outputGain.gain.value = 0.8;

            this.detuneParams = [];  // AudioParams that receive the pitch CV, the modulation and the DETUNE knob
            this.freqParams = [];

            if (this.hasSync) {
                this.node = new AudioWorkletNode(state.audioCtx, VCO_PROCESSOR, {
                    numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [1, 1],
                    channelCount: 1, channelCountMode: 'explicit'
                });
                this.node.connect(this.outputGain, 0);
                this.detuneParams.push(this.node.parameters.get('detune'));
                this.freqParams.push(this.node.parameters.get('frequency'));
                this.syncInNode = state.audioCtx.createGain();   // SYNC IN jack -> worklet input
                this.syncInNode.connect(this.node);
                this.syncOutNode = state.audioCtx.createGain();  // worklet output 1 -> SYNC OUT jack
                this.node.connect(this.syncOutNode, 1);
                // PWM CV: 1 unit of CV moves the pulse width by 0.45 (an LFO at amount 1 sweeps 5 % to 95 %)
                this.pwmGain = state.audioCtx.createGain();
                this.pwmGain.gain.value = 0.45;
                this.pwmGain.connect(this.node.parameters.get('pw'));
            } else {
                const types = { sine: 'sine', tri: 'triangle', saw: 'sawtooth', sqr: 'square' };
                this.waveGains = {};
                this.mixGain = state.audioCtx.createGain();
                this.mixGain.connect(this.outputGain);
                Object.keys(types).forEach(k => {
                    const osc = state.audioCtx.createOscillator();
                    osc.type = types[k];
                    osc.frequency.setValueAtTime(261.63, state.audioCtx.currentTime); // C4
                    const g = state.audioCtx.createGain();
                    g.gain.value = this.levels[k];
                    osc.connect(g);
                    g.connect(this.mixGain);
                    osc.start();
                    this.waveGains[k] = g;
                    this.detuneParams.push(osc.detune);
                    this.freqParams.push(osc.frequency);
                });
            }
            this.detuneParams.forEach(p => { this.cvGain.connect(p); this.modGain.connect(p); });

            this.registerJack('cvPitch', 'PITCH CV', CONFIG.jackTypes.CV_IN, this.cvGain);
            this.registerJack('cvMod', 'MOD CV', CONFIG.jackTypes.CV_IN, this.modGain);
            if (this.hasSync) {
                this.registerJack('syncIn', 'SYNC IN', CONFIG.jackTypes.AUDIO_IN, this.syncInNode);
                this.registerJack('syncOut', 'SYNC OUT', CONFIG.jackTypes.AUDIO_OUT, this.syncOutNode);
                this.registerJack('cvPwm', 'PWM CV', CONFIG.jackTypes.CV_IN, this.pwmGain);
            }
            this.registerJack('audioOut', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.outputGain);
            // The same signal as a control voltage, to use the oscillator in its LOW range as an LFO
            if (this.hasLo) this.registerJack('cvOut', 'CV OUT', CONFIG.jackTypes.CV_OUT, this.outputGain);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            // Legacy WAVEFORM control, not shown: presets, tutorial steps and patches saved before the
            // waveform mix existed select one waveform with it (that waveform at full level, the others at 0).
            const select = document.createElement('select');
            select.className = 'module-select';
            select.innerHTML = `
                <option value="sawtooth">SAW</option>
                <option value="square">SQUARE</option>
                <option value="triangle">TRI</option>
                <option value="sine">SINE</option>
                <option value="mix">MIX</option>
            `;
            const names = { sawtooth: 'saw', square: 'sqr', triangle: 'tri', sine: 'sine' };
            const apply = (v) => {
                if (!names[v]) return; // MIX: the levels are left as they are
                Object.keys(this.levels).forEach(k => this.setLevel(k, k === names[v] ? 1 : 0));
            };
            select.addEventListener('change', (e) => apply(e.target.value));
            this.registerSelectControl('WAVEFORM', select, 'sawtooth', apply);
            this.waveSelect = select;
            select.hidden = true;
            content.appendChild(select);

            // Level of each waveform
            const mixRow = document.createElement('div');
            mixRow.className = 'knob-row knob-row-4';
            if (this.hasLo) {
                // RANGE: AUDIO = normal oscillator; LOW = six octaves lower (about 1 to 16 Hz), for LFO use
                const rangeSelect = document.createElement('select');
                rangeSelect.className = 'module-select';
                rangeSelect.innerHTML = '<option value="audio">AUDIO</option><option value="lo">LOW</option>';
                const applyRange = (v) => { this.lo = v === 'lo'; this.updateFrequency(); this.applyDetune(); };
                rangeSelect.addEventListener('change', (e) => applyRange(e.target.value));
                this.registerSelectControl('RANGE', rangeSelect, 'audio', applyRange);
                content.appendChild(this.segmented(rangeSelect, 'RANGE'));
            } else {
                const mixLabel = document.createElement('span');
                mixLabel.className = 'control-label control-label-block';
                mixLabel.textContent = 'WAVEFORM MIX';
                content.appendChild(mixLabel);
            }
            this.levelKnobs = {};
            [['SINE', 'sine'], ['TRI', 'tri'], ['SAW', 'saw'], ['SQR', 'sqr']].forEach(([label, key]) => {
                const knob = this.createKnobElement(label, 0, 1, key === 'saw' ? 1 : 0, 0.01, (val) => {
                    this.levels[key] = val;
                    this.applyLevel(key);
                    this.updateWaveSelect();
                });
                mixRow.appendChild(knob);
            });
            content.appendChild(mixRow);

            // Octave, Detune and Modulation depth
            const row = document.createElement('div');
            row.className = this.hasSync ? 'knob-row knob-row-4' : 'knob-row knob-row-3';
            row.appendChild(this.createKnobElement('OCTAVE', -2, 2, 0, 1, (val) => {
                this.baseOctave = val;
                this.updateFrequency();
            }));
            row.appendChild(this.createKnobElement('DETUNE', -50, 50, 0, 0.1, (val) => {
                this.detuneCents = val;
                this.applyDetune();
            }));
            row.appendChild(this.createKnobElement('MOD DEPTH (CENT)', 0, 200, 30, 1, (val) => {
                this.modGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            }));
            // Width of the SQR waveform (worklet only; 0.5 = square)
            if (this.hasSync) {
                row.appendChild(this.createKnobElement('PULSE W', 0.05, 0.95, 0.5, 0.01, (val) => {
                    this.node.parameters.get('pw').setValueAtTime(val, state.audioCtx.currentTime);
                }));
            }
            content.appendChild(row);

            // Jacks Row
            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('cvPitch'));
            jacksRow.appendChild(this.createJackElement('cvMod'));
            if (this.hasSync) jacksRow.appendChild(this.createJackElement('syncIn'));
            content.appendChild(jacksRow);

            const jacksRow2 = document.createElement('div');
            jacksRow2.className = 'jacks-row';
            if (this.hasSync) {
                jacksRow2.appendChild(this.createJackElement('syncOut'));
                jacksRow2.appendChild(this.createJackElement('cvPwm'));
            }
            jacksRow2.appendChild(this.createJackElement('audioOut'));
            if (this.hasLo) jacksRow2.appendChild(this.createJackElement('cvOut'));
            content.appendChild(jacksRow2);

            panel.appendChild(content);
        }

        // Sets a waveform level through its knob (the knob callback applies it)
        setLevel(key, v) {
            this.setControl(key.toUpperCase(), v);
        }

        applyLevel(key) {
            const v = this.levels[key], now = state.audioCtx.currentTime;
            if (this.hasSync) {
                this.node.parameters.get(key).setValueAtTime(v, now);
            } else {
                this.waveGains[key].gain.setValueAtTime(v, now);
                const sum = this.levels.sine + this.levels.tri + this.levels.saw + this.levels.sqr;
                this.mixGain.gain.setValueAtTime(sum > 1 ? 1 / sum : 1, now); // same scaling as the worklet
            }
        }

        // The WAVEFORM menu shows the waveform when exactly one is at full level, otherwise MIX
        updateWaveSelect() {
            if (!this.waveSelect) return;
            const L = this.levels;
            const only = (k) => Object.keys(L).every(o => L[o] === (o === k ? 1 : 0));
            const found = [['saw', 'sawtooth'], ['sqr', 'square'], ['tri', 'triangle'], ['sine', 'sine']].find(([k]) => only(k));
            this.waveSelect.value = found ? found[1] : 'mix';
        }

        // DETUNE in cents; in the LOW range it acts 12 times stronger (+-600 cents), so that the octave steps
        // plus the knob cover the whole range of rates without gaps
        applyDetune() {
            const v = this.detuneCents * (this.lo ? 12 : 1);
            this.detuneParams.forEach(p => p.setValueAtTime(v, state.audioCtx.currentTime));
        }

        updateFrequency() {
            const freq = 261.63 * Math.pow(2, this.baseOctave - (this.lo ? 6 : 0));
            this.freqParams.forEach(p => p.setValueAtTime(freq, state.audioCtx.currentTime));
        }
    }

    // --- 2. VCF MODULE ---
    class VCFModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'VCF', x, y);

            this.filter = state.audioCtx.createBiquadFilter();
            this.filter.type = 'lowpass';
            this.filter.frequency.value = 1000;
            this.filter.Q.value = 1;

            // CV Cutoff Input Scaling
            this.cvGain = state.audioCtx.createGain();
            this.cvGain.gain.value = 2400; // Filter modulation sensitivity in cents
            this.cvGain.connect(this.filter.detune);

            // KEY CV: a pitch CV (1 V/octave) added to the cutoff CV with a gain of KEY TRACK / 2, so that
            // with KEY TRACK = 1 the cutoff follows the pitch octave by octave (cvGain converts 1 unit to 2400 cents)
            this.keyGain = state.audioCtx.createGain();
            this.keyGain.gain.value = 0.5;
            this.keyGain.connect(this.cvGain);

            // The jacks are fixed gain nodes; the active filter (biquad or ladder) sits between them
            this.inNode = state.audioCtx.createGain();
            this.outNode = state.audioCtx.createGain();
            this.active = this.filter;
            this.inNode.connect(this.filter);
            this.filter.connect(this.outNode);
            this.ladder = null;          // AudioWorkletNode, created the first time LADDER is selected
            this.cutoffValue = 1000;
            this.resonanceValue = 1;

            this.registerJack('audioIn', 'AUDIO IN', CONFIG.jackTypes.AUDIO_IN, this.inNode);
            this.registerJack('cvCutoff', 'CUTOFF CV', CONFIG.jackTypes.CV_IN, this.cvGain);
            this.registerJack('keyCv', 'KEY CV', CONFIG.jackTypes.CV_IN, this.keyGain);
            this.registerJack('audioOut', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.outNode);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            // Filter Type Selector
            const typeGroup = document.createElement('div');
            typeGroup.className = 'control-group';
            typeGroup.innerHTML = '<span class="control-label">TYPE</span>';
            const select = document.createElement('select');
            select.className = 'module-select';
            select.innerHTML = `
                <option value="lowpass">LOWPASS</option>
                <option value="highpass">HIGHPASS</option>
                <option value="bandpass">BANDPASS</option>
                ${state.ladderReady ? '<option value="ladder">LADDER 24</option>' : ''}
            `;
            select.addEventListener('change', (e) => this.setType(e.target.value));
            this.registerSelectControl('TYPE', select, 'lowpass', (v) => this.setType(v));
            typeGroup.appendChild(this.segmented(select, 'TYPE'));
            content.appendChild(typeGroup);

            // Cutoff & Resonance Knobs
            const knobCutoff = this.createKnobElement('CUTOFF', 20, 12000, 1000, 1, (val) => {
                this.cutoffValue = val;
                this.filter.frequency.setValueAtTime(val, state.audioCtx.currentTime);
                if (this.ladder) this.ladder.parameters.get('cutoff').setValueAtTime(val, state.audioCtx.currentTime);
            }, 'log');
            const knobRes = this.createKnobElement('RESONANCE', 0, 20, 1, 0.1, (val) => {
                this.resonanceValue = val;
                this.filter.Q.setValueAtTime(val, state.audioCtx.currentTime);
                if (this.ladder) this.ladder.parameters.get('resonance').setValueAtTime(VCFModule.ladderResonance(val), state.audioCtx.currentTime);
            });

            // How much the cutoff follows the pitch connected to KEY CV (0 = not at all, 1 = octave by octave)
            const knobKey = this.createKnobElement('KEY TRACK', 0, 1, 1, 0.01, (val) => {
                this.keyGain.gain.setValueAtTime(val * 0.5, state.audioCtx.currentTime);
            });

            content.appendChild(knobCutoff);
            const lowerKnobs = document.createElement('div');
            lowerKnobs.className = 'knob-grid';
            lowerKnobs.appendChild(knobRes);
            lowerKnobs.appendChild(knobKey);
            content.appendChild(lowerKnobs);

            // Jacks
            const jacksRow1 = document.createElement('div');
            jacksRow1.className = 'jacks-row';
            jacksRow1.appendChild(this.createJackElement('audioIn'));
            jacksRow1.appendChild(this.createJackElement('cvCutoff'));
            jacksRow1.appendChild(this.createJackElement('keyCv'));

            const jacksRow2 = document.createElement('div');
            jacksRow2.className = 'jacks-row';
            jacksRow2.appendChild(this.createJackElement('audioOut'));

            content.appendChild(jacksRow1);
            content.appendChild(jacksRow2);

            panel.appendChild(content);
        }

        // RESONANCE knob (0..20) -> ladder feedback (0..4.2); 4 is the self-oscillation threshold
        static ladderResonance(knob) { return knob * 0.21; }

        // Selects the filter type; 'ladder' switches to the 24 dB/octave ladder filter
        setType(type) {
            const ctx = state.audioCtx;
            if (type === 'ladder') {
                if (!state.ladderReady) return;
                if (!this.ladder) {
                    this.ladder = new AudioWorkletNode(ctx, LADDER_PROCESSOR, {
                        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
                        channelCount: 1, channelCountMode: 'explicit'
                    });
                    this.cvGain.connect(this.ladder.parameters.get('detune'));
                }
                this.ladder.parameters.get('cutoff').setValueAtTime(this.cutoffValue, ctx.currentTime);
                this.ladder.parameters.get('resonance').setValueAtTime(VCFModule.ladderResonance(this.resonanceValue), ctx.currentTime);
                this.route(this.ladder);
            } else {
                this.filter.type = type;
                this.route(this.filter);
            }
        }

        // Puts the given node between the input and the output of the module
        route(node) {
            if (this.active === node) return;
            this.inNode.disconnect(this.active);
            this.active.disconnect(this.outNode);
            this.inNode.connect(node);
            node.connect(this.outNode);
            this.active = node;
        }
    }

    // --- 3. VCA MODULE ---
    class VCAModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'VCA', x, y);

            this.gainNode = state.audioCtx.createGain();
            this.gainNode.gain.value = 0.0; // Initially silent, controlled by CV/envelope

            this.cvAmountGain = state.audioCtx.createGain();
            this.cvAmountGain.gain.value = 1.0;
            // The effective gain is clamp(INITIAL GAIN + CV * CV AMOUNT), applied to the gain parameter:
            // without a limit a bipolar LFO would push the gain below zero (phase inversion,
            // not tremolo). The WaveShaper (curve over [-1, 1]: -1 -> 0, 0 -> 0, 1 -> 1; outside the
            // range it stays at the extreme value) keeps the gain between 0 and 1.
            this.initialGainSource = state.audioCtx.createConstantSource();
            this.initialGainSource.offset.value = 0.0;
            this.initialGainSource.start();

            this.gainSum = state.audioCtx.createGain();
            this.initialGainSource.connect(this.gainSum);
            this.cvAmountGain.connect(this.gainSum);

            this.gainClamp = state.audioCtx.createWaveShaper();
            this.gainClamp.curve = new Float32Array([0, 0, 1]);
            this.gainSum.connect(this.gainClamp);
            this.gainClamp.connect(this.gainNode.gain);

            this.registerJack('audioIn', 'AUDIO IN', CONFIG.jackTypes.AUDIO_IN, this.gainNode);
            this.registerJack('cvIn', 'CV IN', CONFIG.jackTypes.CV_IN, this.cvAmountGain);
            this.registerJack('audioOut', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.gainNode);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const knobInitial = this.createKnobElement('INITIAL GAIN', 0, 1, 0, 0.01, (val) => {
                this.initialGainSource.offset.setValueAtTime(val, state.audioCtx.currentTime);
            });
            const knobCvAmt = this.createKnobElement('CV AMOUNT', 0, 1, 1, 0.01, (val) => {
                this.cvAmountGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });

            content.appendChild(knobInitial);
            content.appendChild(knobCvAmt);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('audioIn'));
            jacksRow.appendChild(this.createJackElement('cvIn'));

            const jacksRow2 = document.createElement('div');
            jacksRow2.className = 'jacks-row';
            jacksRow2.appendChild(this.createJackElement('audioOut'));

            content.appendChild(jacksRow);
            content.appendChild(jacksRow2);

            panel.appendChild(content);
        }
    }

    // --- 4. ADSR ENVELOPE MODULE ---
    class ADSRModule extends BaseModule {
        constructor(id, x, y, title = 'ADSR') {
            super(id, title, x, y);

            this.attack = 0.01;
            this.decay = 0.2;
            this.sustain = 0.5;
            this.release = 0.5;
            this.curve = 'exp'; // 'exp' = exponential stages (RC circuit of analog envelopes), 'lin' = straight ramps

            // The module generates a DC constant (value 1) whose amplitude is modulated by the envelope profile
            this.constantSource = state.audioCtx.createConstantSource();
            this.constantSource.offset.value = 1.0;
            this.constantSource.start();

            this.envGain = state.audioCtx.createGain();
            this.envGain.gain.value = 0.0;
            this.constantSource.connect(this.envGain);

            // Virtual receiver for gate triggers
            this.gateDummyNode = {
                triggerGate: (active) => this.handleGate(active)
            };

            this.registerJack('gateIn', 'GATE IN', CONFIG.jackTypes.GATE_IN, this.gateDummyNode);
            this.registerJack('envOut', 'ENV OUT', CONFIG.jackTypes.CV_OUT, this.envGain);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const knobA = this.createKnobElement('ATTACK', 0.001, 3, 0.01, 0.01, (v) => this.attack = v);
            const knobD = this.createKnobElement('DECAY', 0.01, 3, 0.2, 0.01, (v) => this.decay = v);
            const knobS = this.createKnobElement('SUSTAIN', 0, 1, 0.5, 0.01, (v) => this.sustain = v);
            const knobR = this.createKnobElement('RELEASE', 0.01, 5, 0.5, 0.01, (v) => this.release = v);

            const knobGrid = document.createElement('div');
            knobGrid.className = 'knob-grid';
            [knobA, knobD, knobS, knobR].forEach(k => knobGrid.appendChild(k));
            content.appendChild(knobGrid);

            const curveGroup = document.createElement('div');
            curveGroup.className = 'control-group';
            curveGroup.innerHTML = '<span class="control-label">CURVE</span>';
            const curveSelect = document.createElement('select');
            curveSelect.className = 'module-select';
            curveSelect.innerHTML = '<option value="exp">EXP</option><option value="lin">LIN</option>';
            curveSelect.addEventListener('change', (e) => { this.curve = e.target.value; });
            this.registerSelectControl('CURVE', curveSelect, 'exp', (v) => { this.curve = v; });
            curveGroup.appendChild(this.segmented(curveSelect, 'CURVE'));
            content.appendChild(curveGroup);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('gateIn'));
            jacksRow.appendChild(this.createJackElement('envOut'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }

        handleGate(active) {
            const now = state.audioCtx.currentTime;
            const param = this.envGain.gain;
            const v0 = param.value; // current level, also when a stage is still running
            param.cancelScheduledValues(now);
            param.setValueAtTime(v0, now);
            const A = Math.max(0.005, this.attack);

            if (this.curve === 'lin') {
                if (active) {
                    param.linearRampToValueAtTime(1.0, now + A);
                    param.linearRampToValueAtTime(this.sustain, now + A + Math.max(0.005, this.decay));
                } else {
                    param.linearRampToValueAtTime(0.0, now + Math.max(0.005, this.release));
                }
                return;
            }

            // Exponential stages, like the capacitor charge and discharge of analog envelopes.
            // Attack: charge towards a level above the peak (1.3), cut when the peak (1) is reached after
            // exactly ATTACK seconds, so the attack is fast at first and slows near the top.
            // Decay and release: exponential approach to the target; DECAY and RELEASE are the times
            // to cover about 98 % of the distance (time constant = time / 4).
            if (active) {
                if (v0 < 1) {
                    const T = 1.3;
                    const tau = -A / Math.log((T - 1) / (T - v0));
                    param.setTargetAtTime(T, now, tau);
                    param.setValueAtTime(1.0, now + A);
                } else {
                    param.setValueAtTime(1.0, now);
                }
                param.setTargetAtTime(this.sustain, now + A, Math.max(0.005, this.decay) / 4);
            } else {
                param.setTargetAtTime(0.0, now, Math.max(0.01, this.release) / 4);
            }
        }
    }

    // --- 5. LFO MODULE ---
    class LFOModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'LFO', x, y);

            this.osc = state.audioCtx.createOscillator();
            this.osc.frequency.value = 2.0; // 2 Hz
            this.osc.type = 'sine';
            this.osc.start();

            this.amountGain = state.audioCtx.createGain();
            this.amountGain.gain.value = 1.0;
            this.osc.connect(this.amountGain);

            this.registerJack('out', 'LFO OUT', CONFIG.jackTypes.CV_OUT, this.amountGain);
            // CV added to the AMOUNT: with AMOUNT at 0 the LFO depth follows the incoming CV (e.g. the mod wheel)
            this.registerJack('cvAmount', 'AMOUNT CV', CONFIG.jackTypes.CV_IN, this.amountGain.gain);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const waveGroup = document.createElement('div');
            waveGroup.className = 'control-group';
            waveGroup.innerHTML = '<span class="control-label">WAVE</span>';
            const select = document.createElement('select');
            select.className = 'module-select';
            select.innerHTML = `
                <option value="sine">SINE</option>
                <option value="triangle">TRI</option>
                <option value="square">SQ</option>
                <option value="sawtooth">SAW</option>
            `;
            select.addEventListener('change', (e) => { this.osc.type = e.target.value; });
            this.registerSelectControl('WAVE', select, 'sine', (v) => { this.osc.type = v; });
            waveGroup.appendChild(this.segmented(select, "WAVE"));
            content.appendChild(waveGroup);

            const knobRate = this.createKnobElement('RATE (HZ)', 0.1, 20, 2.0, 0.1, (val) => {
                this.osc.frequency.setValueAtTime(val, state.audioCtx.currentTime);
            });
            const knobAmt = this.createKnobElement('AMOUNT', 0, 5, 1.0, 0.1, (val) => {
                this.amountGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });

            content.appendChild(knobRate);
            content.appendChild(knobAmt);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('cvAmount'));
            jacksRow.appendChild(this.createJackElement('out'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }
    }

    // --- 6. MASTER OUTPUT MODULE ---
    class MasterOutputModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'OUTPUT', x, y);

            this.masterGain = state.audioCtx.createGain();
            this.masterGain.gain.value = 0.7; // Safety output level

            this.limiter = state.audioCtx.createDynamicsCompressor();
            this.limiter.threshold.value = -1.0;
            this.limiter.knee.value = 0.0;
            this.limiter.ratio.value = 20.0;
            this.limiter.attack.value = 0.001;
            this.limiter.release.value = 0.1;

            // Mute stage at the very end of the chain: the patch keeps running while the output is silent
            this.muteGain = state.audioCtx.createGain();
            this.muteGain.gain.value = 1;

            this.masterGain.connect(this.limiter);
            this.limiter.connect(this.muteGain);
            this.muteGain.connect(state.audioCtx.destination);

            // Level detector for the SIGNAL LED: a parallel tap after the volume, it does not alter the signal
            this.meter = state.audioCtx.createAnalyser();
            this.meter.fftSize = 1024;
            this.meterData = new Float32Array(this.meter.fftSize);
            this.masterGain.connect(this.meter);

            let ledOn = null;
            const updateLed = () => {
                this.meter.getFloatTimeDomainData(this.meterData);
                let peak = 0;
                for (let i = 0; i < this.meterData.length; i++) {
                    const a = Math.abs(this.meterData[i]);
                    if (a > peak) peak = a;
                }
                const on = peak > 0.0005; // about -66 dBFS
                if (on !== ledOn) {
                    const led = this.element && this.element.querySelector('#master-led');
                    if (led) {
                        ledOn = on;
                        led.classList.toggle('active', on);
                    }
                }
                requestAnimationFrame(updateLed);
            };
            requestAnimationFrame(updateLed); // the first frame comes after render(): the LED already exists

            this.registerJack('audioIn', 'AUDIO IN', CONFIG.jackTypes.AUDIO_IN, this.masterGain);

            this.render();
        }

        // Short ramp instead of an instant cut, to avoid a click
        setMuted(muted) {
            this.muteGain.gain.setTargetAtTime(muted ? 0 : 1, state.audioCtx.currentTime, 0.02);
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const knobVol = this.createKnobElement('VOLUME', 0, 1, 0.7, 0.01, (val) => {
                this.masterGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });

            // Audio activity indicator LED
            const ledGroup = document.createElement('div');
            ledGroup.className = 'control-group';
            ledGroup.innerHTML = '<span class="control-label">SIGNAL</span><div class="led-indicator" id="master-led"></div>';

            content.appendChild(knobVol);
            content.appendChild(ledGroup);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('audioIn'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }
    }

    // --- 8. NOISE MODULE ---
    class NoiseModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'NOISE', x, y);

            const ctx = state.audioCtx;
            const length = Math.floor(ctx.sampleRate * 2); // 2 seconds of looping noise

            const white = new Float32Array(length);
            const pink = new Float32Array(length);
            // Pink noise: Paul Kellet filter (approximation of -3 dB/octave)
            let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
            for (let i = 0; i < length; i++) {
                const w = Math.random() * 2 - 1;
                white[i] = w;
                b0 = 0.99886 * b0 + w * 0.0555179;
                b1 = 0.99332 * b1 + w * 0.0750759;
                b2 = 0.96900 * b2 + w * 0.1538520;
                b3 = 0.86650 * b3 + w * 0.3104856;
                b4 = 0.55000 * b4 + w * 0.5329522;
                b5 = -0.7616 * b5 - w * 0.0168980;
                pink[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
                b6 = w * 0.115926;
            }

            const makeLoop = (data) => {
                const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
                buffer.getChannelData(0).set(data);
                const source = ctx.createBufferSource();
                source.buffer = buffer;
                source.loop = true;
                source.start();
                return source;
            };

            this.whiteGain = ctx.createGain();
            this.pinkGain = ctx.createGain();
            this.pinkGain.gain.value = 0.0;
            this.levelGain = ctx.createGain();
            this.levelGain.gain.value = 0.5;

            makeLoop(white).connect(this.whiteGain);
            makeLoop(pink).connect(this.pinkGain);
            this.whiteGain.connect(this.levelGain);
            this.pinkGain.connect(this.levelGain);

            this.registerJack('out', 'NOISE OUT', CONFIG.jackTypes.AUDIO_OUT, this.levelGain);

            this.render();
        }

        setType(type) {
            const now = state.audioCtx.currentTime;
            this.whiteGain.gain.setValueAtTime(type === 'white' ? 1 : 0, now);
            this.pinkGain.gain.setValueAtTime(type === 'pink' ? 1 : 0, now);
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const typeGroup = document.createElement('div');
            typeGroup.className = 'control-group';
            typeGroup.innerHTML = '<span class="control-label">TYPE</span>';
            const select = document.createElement('select');
            select.className = 'module-select';
            select.innerHTML = `
                <option value="white">WHITE</option>
                <option value="pink">PINK</option>
            `;
            select.addEventListener('change', (e) => this.setType(e.target.value));
            this.registerSelectControl('TYPE', select, 'white', (v) => this.setType(v));
            typeGroup.appendChild(this.segmented(select, "TYPE"));
            content.appendChild(typeGroup);

            const knobLevel = this.createKnobElement('LEVEL', 0, 1, 0.5, 0.01, (val) => {
                this.levelGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });
            content.appendChild(knobLevel);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('out'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }
    }

    // --- 9. ATTENUATOR / OFFSET MODULE (two channels) ---
    // Each channel: output = input * LEVEL + OFFSET. LEVEL is bipolar (attenuverter):
    // negative values invert the signal. With no cable at the input the channel is a fixed CV source.
    class AttenuatorModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'ATT/OFFSET', x, y);

            const ctx = state.audioCtx;
            this.channels = {};
            ['A', 'B'].forEach(name => {
                const input = ctx.createGain();
                input.gain.value = 1.0; // LEVEL

                const offset = ctx.createConstantSource();
                offset.offset.value = 0.0;
                offset.start();

                const output = ctx.createGain();
                output.gain.value = 1.0;

                input.connect(output);
                offset.connect(output);

                this.registerJack('in' + name, 'IN ' + name, CONFIG.jackTypes.CV_IN, input);
                this.registerJack('out' + name, 'OUT ' + name, CONFIG.jackTypes.CV_OUT, output);
                this.channels[name] = { input, offset, output };
            });

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const knobGrid = document.createElement('div');
            knobGrid.className = 'knob-grid';
            content.appendChild(knobGrid);
            ['A', 'B'].forEach(name => {
                const ch = this.channels[name];
                knobGrid.appendChild(this.createKnobElement('LEVEL ' + name, -1, 1, 1, 0.01, (val) => {
                    ch.input.gain.setValueAtTime(val, state.audioCtx.currentTime);
                }));
                knobGrid.appendChild(this.createKnobElement('OFFSET ' + name, -1, 1, 0, 0.01, (val) => {
                    ch.offset.offset.setValueAtTime(val, state.audioCtx.currentTime);
                }));
            });

            ['A', 'B'].forEach(name => {
                const jacksRow = document.createElement('div');
                jacksRow.className = 'jacks-row';
                jacksRow.appendChild(this.createJackElement('in' + name));
                jacksRow.appendChild(this.createJackElement('out' + name));
                content.appendChild(jacksRow);
            });

            panel.appendChild(content);
        }
    }

    // --- 9b. MIXER MODULE ---
    // Four audio inputs, each with its own level, summed into one output. The sum is not
    // normalised: with several inputs at full level the signal can exceed 1 (the OUTPUT limiter
    // catches it at the end of the chain).
    class MixerModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'MIXER', x, y);

            const ctx = state.audioCtx;
            this.sum = ctx.createGain();
            this.sum.gain.value = 1.0;
            this.channelGains = [];
            for (let i = 1; i <= 4; i++) {
                const g = ctx.createGain();
                g.gain.value = 0.7; // LEVEL default
                g.connect(this.sum);
                this.channelGains.push(g);
                this.registerJack('in' + i, 'IN ' + i, CONFIG.jackTypes.AUDIO_IN, g);
            }
            this.registerJack('out', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.sum);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const knobGrid = document.createElement('div');
            knobGrid.className = 'knob-grid';
            content.appendChild(knobGrid);
            this.channelGains.forEach((g, i) => {
                knobGrid.appendChild(this.createKnobElement('LEVEL ' + (i + 1), 0, 1, 0.7, 0.01, (val) => {
                    g.gain.setValueAtTime(val, state.audioCtx.currentTime);
                }));
            });

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            ['in1', 'in2', 'in3', 'in4', 'out'].forEach(j => jacksRow.appendChild(this.createJackElement(j)));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }
    }

    // --- 10. DELAY MODULE ---
    class DelayModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'DELAY', x, y);

            const ctx = state.audioCtx;
            this.input = ctx.createGain();
            this.dryGain = ctx.createGain();
            this.wetGain = ctx.createGain();
            this.output = ctx.createGain();

            this.delay = ctx.createDelay(1.0);
            this.delay.delayTime.value = 0.3;

            // Feedback loop: delay -> low-pass filter (darkens the highs at each repeat)
            // -> feedback gain (maximum 0.95: below 1 the repeats always decay) -> delay
            this.damping = ctx.createBiquadFilter();
            this.damping.type = 'lowpass';
            this.damping.frequency.value = 4000;
            this.feedback = ctx.createGain();
            this.feedback.gain.value = 0.4;

            this.dryGain.gain.value = 0.7;
            this.wetGain.gain.value = 0.3;

            this.input.connect(this.dryGain);
            this.dryGain.connect(this.output);
            this.input.connect(this.delay);
            this.delay.connect(this.wetGain);
            this.wetGain.connect(this.output);
            this.delay.connect(this.damping);
            this.damping.connect(this.feedback);
            this.feedback.connect(this.delay);

            this.registerJack('audioIn', 'AUDIO IN', CONFIG.jackTypes.AUDIO_IN, this.input);
            this.registerJack('audioOut', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.output);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            // Time on a logarithmic scale; the change is smoothed to avoid clicks and abrupt glides
            const knobTime = this.createKnobElement('TIME (MS)', 10, 1000, 300, 1, (val) => {
                this.delay.delayTime.setTargetAtTime(val / 1000, state.audioCtx.currentTime, 0.05);
            }, 'log');
            const knobFb = this.createKnobElement('FEEDBACK', 0, 0.95, 0.4, 0.01, (val) => {
                this.feedback.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });
            const knobMix = this.createKnobElement('MIX', 0, 1, 0.3, 0.01, (val) => {
                const now = state.audioCtx.currentTime;
                this.dryGain.gain.setValueAtTime(1 - val, now);
                this.wetGain.gain.setValueAtTime(val, now);
            });

            content.appendChild(knobTime);
            content.appendChild(knobFb);
            content.appendChild(knobMix);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('audioIn'));
            jacksRow.appendChild(this.createJackElement('audioOut'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }
    }

    // --- 7. KEYBOARD CONTROLLER MODULE ---
    class KeyboardControllerModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'KEYBOARD', x, y);

            // Pitch CV constant generator
            this.cvPitchSource = state.audioCtx.createConstantSource();
            this.cvPitchSource.offset.value = 0;
            this.noteIndex = 0;
            this.bend = 0;
            this.glide = 0; // portamento time in seconds (0 = off)
            this.priority = 'last'; // which held key sounds: 'last' pressed, 'low'est, 'high'est
            this.cvPitchSource.start();

            // Pitch bend is a separate constant, summed with the (possibly gliding) note pitch,
            // so a bend never interrupts a glide
            this.bendSource = state.audioCtx.createConstantSource();
            this.bendSource.offset.value = 0;
            this.bendSource.start();
            this.pitchSum = state.audioCtx.createGain();
            this.cvPitchSource.connect(this.pitchSum);
            this.bendSource.connect(this.pitchSum);

            // Modulation wheel: a constant CV between 0 and 1 (knob on the panel, MIDI CC 1)
            this.modSource = state.audioCtx.createConstantSource();
            this.modSource.offset.value = 0;
            this.modSource.start();

            // Virtual gate output trigger: several targets possible (one gate cable for each connected ADSR)
            this.gateTargets = new Set();

            this.registerJack('pitchOut', 'PITCH CV', CONFIG.jackTypes.CV_OUT, this.pitchSum);
            this.registerJack('modOut', 'MOD CV', CONFIG.jackTypes.CV_OUT, this.modSource);
            this.registerJack('gateOut', 'GATE OUT', CONFIG.jackTypes.GATE_OUT, {
                connectGate: (target) => {
                    this.gateTargets.add(target);
                    // Cable connected while a key is held: the target starts immediately in gate-on
                    if (state.activeNotes.size > 0 && typeof target.triggerGate === 'function') {
                        target.triggerGate(true);
                    }
                },
                disconnectGate: (target) => {
                    // Removes only the target of the disconnected cable; the other gate cables stay active
                    if (this.gateTargets.delete(target) && typeof target.triggerGate === 'function') {
                        target.triggerGate(false); // avoids an envelope stuck in sustain
                    }
                }
            });

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const infoText = document.createElement('div');
            infoText.style.fontSize = '9px';
            infoText.style.textAlign = 'center';
            infoText.innerText = 'CONTROLS PITCH AND GATE VIA THE KEYBOARD BELOW.';
            content.appendChild(infoText);

            const knobGrid = document.createElement('div');
            knobGrid.className = 'knob-grid';
            knobGrid.appendChild(this.createKnobElement('MOD WHEEL', 0, 1, 0, 0.01, (val) => {
                this.modSource.offset.setTargetAtTime(val, state.audioCtx.currentTime, 0.01);
                if (wheels.mod) wheels.mod.set(val); // keeps the on-screen wheel in step with the knob, MIDI and patches
            }));
            // Portamento: time taken to slide from one note to the next (0 = off)
            knobGrid.appendChild(this.createKnobElement('GLIDE (S)', 0, 1.5, 0, 0.01, (val) => { this.glide = val; }));
            content.appendChild(knobGrid);

            // Note priority (the keyboard is monophonic): with several keys held, which one sounds
            const prioGroup = document.createElement('div');
            prioGroup.className = 'control-group';
            prioGroup.innerHTML = '<span class="control-label">NOTE PRIORITY</span>';
            const prioSelect = document.createElement('select');
            prioSelect.className = 'module-select';
            prioSelect.innerHTML = '<option value="last">LAST</option><option value="low">LOW</option><option value="high">HIGH</option>';
            prioSelect.addEventListener('change', (e) => { this.priority = e.target.value; });
            this.registerSelectControl('NOTE PRIORITY', prioSelect, 'last', (v) => { this.priority = v; });
            prioGroup.appendChild(this.segmented(prioSelect, 'NOTE PRIORITY'));
            content.appendChild(prioGroup);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('pitchOut'));
            jacksRow.appendChild(this.createJackElement('modOut'));
            jacksRow.appendChild(this.createJackElement('gateOut'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }

        // Converts the note index (relative to C4) into a 1V/octave CV: 12 semitones = 1 V
        setPitch(noteIndex) {
            this.noteIndex = noteIndex;
            const p = this.cvPitchSource.offset, now = state.audioCtx.currentTime, target = noteIndex / 12.0;
            p.cancelScheduledValues(now);
            if (this.glide > 0) {
                // Portamento: a linear ramp in the pitch CV (constant glide time, in octaves) from wherever it is now
                p.setValueAtTime(p.value, now);
                p.linearRampToValueAtTime(target, now + this.glide);
            } else {
                p.setValueAtTime(target, now);
            }
        }

        // Pitch bend in semitones (from the MIDI pitch wheel), added to the pitch CV
        setBend(semitones) {
            this.bend = semitones;
            if (wheels.pitch) wheels.pitch.set(semitones / 2); // the on-screen wheel covers -1..1 = -2..+2 semitones
            this.bendSource.offset.setTargetAtTime(semitones / 12.0, state.audioCtx.currentTime, 0.01);
            const arp = state.modules['arp1'];
            if (arp) arp.applyPitch();
            const seq = state.modules['seq1'];
            if (seq && seq.running) seq.applyPitch();
        }

        // The held key that sounds, by note priority (held = state.activeNotes, in the order pressed)
        pickNote(held) {
            const notes = Array.from(held);
            if (notes.length === 0) return null;
            if (this.priority === 'low') return Math.min(...notes);
            if (this.priority === 'high') return Math.max(...notes);
            return notes[notes.length - 1];
        }

        playNote(noteIndex) {
            this.setPitch(noteIndex);

            // Send gate-on signal
            this.gateTargets.forEach(target => {
                if (typeof target.triggerGate === 'function') target.triggerGate(true);
            });
        }

        stopNote() {
            // Send gate-off signal
            this.gateTargets.forEach(target => {
                if (typeof target.triggerGate === 'function') target.triggerGate(false);
            });
        }
    }

    // --- 11. ARPEGGIATOR MODULE ---
    // Turns the keys held on KEYBOARD into a repeating sequence of single notes. It has its own
    // PITCH CV and GATE OUT, to be patched in place of the KEYBOARD ones. The held keys reach it
    // directly (no cable), the way a hardware arpeggiator sits between the keys and the voice.
    class ArpeggiatorModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'ARPEGGIATOR', x, y);

            this.cvPitchSource = state.audioCtx.createConstantSource();
            this.cvPitchSource.offset.value = 0;
            this.cvPitchSource.start();

            this.gateTargets = new Set();
            this.gateOn = false;

            this.notes = [];          // sounding notes (note indexes, like state.activeNotes), in the order played
            this.physical = new Set(); // keys physically held right now
            this.hold = false;
            this.pattern = 'up';
            this.division = 2;        // steps per beat: 1 = 1/4, 2 = 1/8, 4 = 1/16
            this.tempo = 120;
            this.octaves = 1;
            this.gateLength = 0.5;

            this.running = false;
            this.step = 0;
            this.nextTime = 0;
            this.currentNote = 0;
            this.timer = 0;
            this.gateTimer = 0;

            this.registerJack('pitchOut', 'PITCH CV', CONFIG.jackTypes.CV_OUT, this.cvPitchSource);
            this.registerJack('gateOut', 'GATE OUT', CONFIG.jackTypes.GATE_OUT, {
                connectGate: (target) => {
                    this.gateTargets.add(target);
                    if (this.gateOn && typeof target.triggerGate === 'function') target.triggerGate(true);
                },
                disconnectGate: (target) => {
                    if (this.gateTargets.delete(target) && typeof target.triggerGate === 'function') {
                        target.triggerGate(false);
                    }
                }
            });

            this.render();
        }

        makeSelect(label, options, defaultValue, apply) {
            const group = document.createElement('div');
            group.className = 'control-group';
            group.innerHTML = `<span class="control-label">${label}</span>`;
            const select = document.createElement('select');
            select.className = 'module-select';
            select.innerHTML = options.map(([v, text]) => `<option value="${v}">${text}</option>`).join('');
            select.addEventListener('change', (e) => apply(e.target.value));
            this.registerSelectControl(label, select, defaultValue, apply);
            group.appendChild(this.segmented(select, label));
            return group;
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            content.appendChild(this.makeSelect('PATTERN',
                [['up', 'UP'], ['down', 'DOWN'], ['updown', 'UP/DOWN'], ['played', 'PLAYED']],
                'up', (v) => { this.pattern = v; }));

            const row = document.createElement('div');
            row.className = 'select-row';
            row.appendChild(this.makeSelect('RATE',
                [['1', '1/4'], ['2', '1/8'], ['4', '1/16']],
                '2', (v) => { this.division = parseInt(v, 10); }));
            row.appendChild(this.makeSelect('HOLD',
                [['off', 'OFF'], ['on', 'ON']],
                'off', (v) => this.setHold(v === 'on')));
            content.appendChild(row);

            const knobGrid = document.createElement('div');
            knobGrid.className = 'knob-grid';
            knobGrid.appendChild(this.createKnobElement('TEMPO (BPM)', 40, 240, 120, 1, (v) => { this.tempo = v; }));
            knobGrid.appendChild(this.createKnobElement('OCTAVES', 1, 3, 1, 1, (v) => { this.octaves = v; }));
            knobGrid.appendChild(this.createKnobElement('GATE LEN', 0.1, 0.95, 0.5, 0.01, (v) => { this.gateLength = v; }));
            content.appendChild(knobGrid);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('pitchOut'));
            jacksRow.appendChild(this.createJackElement('gateOut'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }

        // The notes of the current cycle, according to PATTERN and OCTAVES
        sequence() {
            const base = this.pattern === 'played' ? this.notes : [...this.notes].sort((a, b) => a - b);
            const asc = [];
            for (let o = 0; o < this.octaves; o++) base.forEach(n => asc.push(n + 12 * o));
            if (this.pattern === 'down') return asc.reverse();
            if (this.pattern === 'updown') return asc.length > 2 ? asc.concat(asc.slice(1, -1).reverse()) : asc;
            return asc;
        }

        stepDuration() {
            return 60 / this.tempo / this.division;
        }

        // Pitch CV for the current note: 1V/octave, with the keyboard octave shift and the MIDI pitch bend
        applyPitch() {
            const kbd = state.modules['kbd1'];
            const bend = kbd ? kbd.bend : 0;
            const idx = this.currentNote + state.octaveOffset * 12 + bend;
            this.cvPitchSource.offset.setValueAtTime(idx / 12.0, state.audioCtx.currentTime);
        }

        setGate(active) {
            if (this.gateOn === active) return;
            this.gateOn = active;
            this.gateTargets.forEach(t => {
                if (typeof t.triggerGate === 'function') t.triggerGate(active);
            });
        }

        noteOn(noteIndex) {
            if (!this.notes.includes(noteIndex)) this.notes.push(noteIndex);
            this.physical.add(noteIndex);
            this.start();
        }

        noteOff(noteIndex) {
            this.physical.delete(noteIndex);
            if (this.hold) return;
            this.notes = this.notes.filter(n => n !== noteIndex);
            if (this.notes.length === 0) this.stop();
        }

        // HOLD on: released keys keep sounding and new keys are added. HOLD off: only the held keys remain.
        setHold(on) {
            this.hold = on;
            if (!on) {
                this.notes = this.notes.filter(n => this.physical.has(n));
                if (this.notes.length === 0) this.stop();
            }
        }

        start() {
            if (this.running) return;
            this.running = true;
            this.step = 0;
            this.nextTime = state.audioCtx.currentTime;
            this.tick();
        }

        stop() {
            this.running = false;
            clearTimeout(this.timer);
            clearTimeout(this.gateTimer);
            this.setGate(false);
        }

        tick() {
            if (!this.running) return;
            const seq = this.sequence();
            if (seq.length === 0) { this.stop(); return; }

            this.currentNote = seq[this.step % seq.length];
            this.step++;
            this.applyPitch();
            this.setGate(true);

            const dur = this.stepDuration();
            clearTimeout(this.gateTimer);
            this.gateTimer = setTimeout(() => this.setGate(false), dur * this.gateLength * 1000);

            // Next step on an exact grid; if the page was throttled and time was lost, resynchronise
            const now = state.audioCtx.currentTime;
            this.nextTime += dur;
            if (this.nextTime < now) this.nextTime = now + dur;
            this.timer = setTimeout(() => this.tick(), Math.max(0, (this.nextTime - now) * 1000));
        }
    }

    // --- 12. SEQUENCER MODULE ---
    // 16 steps. Each step has a pitch (semitones from C4, -12..+24) and a gate on/off.
    // Own clock (TEMPO and RATE), RUN/STOP button, outputs PITCH CV and GATE OUT like the ARPEGGIATOR.
    // The key last pressed on the keyboard transposes the whole sequence (C4 = no transposition).
    class SequencerModule extends BaseModule {
        static get STEPS() { return 16; }
        static get MIN() { return -12; }
        static get MAX() { return 24; }

        constructor(id, x, y) {
            super(id, 'SEQUENCER', x, y);
            this.fixed = true; // fixed over two slots (see LAYOUTS); not movable
            this.span = 2;

            const N = SequencerModule.STEPS;
            this.pitch = new Array(N).fill(0);
            this.gate = new Array(N).fill(true);
            this.length = N;
            this.division = 4;      // steps per beat: 1 = 1/4, 2 = 1/8, 4 = 1/16
            this.tempo = 120;
            this.gateLength = 0.5;
            this.keyTrans = true;
            this.transpose = 0;     // note index of the last key pressed, relative to C4

            this.cvPitchSource = state.audioCtx.createConstantSource();
            this.cvPitchSource.offset.value = 0;
            this.cvPitchSource.start();
            this.gateTargets = new Set();
            this.gateOn = false;

            this.running = false;
            this.step = 0;
            this.currentPitch = 0;
            this.nextTime = 0;
            this.timer = 0;
            this.gateTimer = 0;

            this.registerJack('pitchOut', 'PITCH CV', CONFIG.jackTypes.CV_OUT, this.cvPitchSource);
            this.registerJack('gateOut', 'GATE OUT', CONFIG.jackTypes.GATE_OUT, {
                connectGate: (target) => {
                    this.gateTargets.add(target);
                    if (this.gateOn && typeof target.triggerGate === 'function') target.triggerGate(true);
                },
                disconnectGate: (target) => {
                    if (this.gateTargets.delete(target) && typeof target.triggerGate === 'function') {
                        target.triggerGate(false);
                    }
                }
            });

            this.render();
        }

        static noteName(semitones) {
            const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
            const n = ((semitones % 12) + 12) % 12;
            return names[n] + (4 + Math.floor(semitones / 12));
        }

        render() {
            const panel = this.renderBase(320);
            panel.classList.add('module-wide');

            const readout = document.createElement('span');
            readout.className = 'seq-readout';
            panel.querySelector('.module-header').appendChild(readout);
            this.readout = readout;

            const content = document.createElement('div');
            content.className = 'module-content';

            // --- steps ---
            const steps = document.createElement('div');
            steps.className = 'seq-steps';
            this.bars = []; this.gateBtns = []; this.cols = [];
            const N = SequencerModule.STEPS, MIN = SequencerModule.MIN, MAX = SequencerModule.MAX;

            for (let i = 0; i < N; i++) {
                const col = document.createElement('div');
                col.className = 'seq-col';

                const bar = document.createElement('div');
                bar.className = 'seq-bar';
                bar.tabIndex = 0;
                bar.setAttribute('role', 'slider');
                bar.setAttribute('aria-label', `Step ${i + 1} pitch`);
                bar.setAttribute('aria-valuemin', String(MIN));
                bar.setAttribute('aria-valuemax', String(MAX));
                const fill = document.createElement('div');
                fill.className = 'seq-fill';
                bar.appendChild(fill);
                const mark = document.createElement('div');
                mark.className = 'seq-zero'; // marks C4
                bar.appendChild(mark);

                const fromPointer = (e) => {
                    const r = bar.getBoundingClientRect();
                    const t = 1 - (e.clientY - r.top) / r.height;
                    this.setPitch(i, Math.round(MIN + t * (MAX - MIN)));
                };
                bar.addEventListener('pointerdown', (e) => {
                    e.preventDefault();
                    bar.setPointerCapture(e.pointerId);
                    bar.dataset.drag = '1';
                    fromPointer(e);
                });
                bar.addEventListener('pointermove', (e) => {
                    if (bar.dataset.drag) fromPointer(e);
                    this.showReadout(i);
                });
                const end = () => { delete bar.dataset.drag; };
                bar.addEventListener('pointerup', end);
                bar.addEventListener('pointercancel', end);
                bar.addEventListener('pointerenter', () => this.showReadout(i));
                bar.addEventListener('pointerleave', () => { if (!bar.dataset.drag) this.showReadout(-1); });
                bar.addEventListener('dblclick', () => this.setPitch(i, 0));
                bar.addEventListener('wheel', (e) => {
                    e.preventDefault();
                    if (e.deltaY === 0) return;
                    this.setPitch(i, this.pitch[i] + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 12 : 1));
                    scheduleAutosave();
                }, { passive: false });
                bar.addEventListener('keydown', (e) => {
                    let v = null;
                    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') v = this.pitch[i] + (e.shiftKey ? 12 : 1);
                    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') v = this.pitch[i] - (e.shiftKey ? 12 : 1);
                    else if (e.key === 'Home') v = MIN;
                    else if (e.key === 'End') v = MAX;
                    if (v === null) return;
                    e.preventDefault();
                    this.setPitch(i, v);
                    scheduleAutosave();
                });

                const gbtn = document.createElement('button');
                gbtn.className = 'seq-gate';
                gbtn.type = 'button';
                gbtn.setAttribute('aria-label', `Step ${i + 1} gate`);
                gbtn.addEventListener('click', () => { this.setGateStep(i, !this.gate[i]); scheduleAutosave(); });

                const num = document.createElement('span');
                num.className = 'seq-num';
                num.textContent = String(i + 1);

                col.appendChild(bar); col.appendChild(gbtn); col.appendChild(num);
                steps.appendChild(col);
                this.bars.push(bar); this.gateBtns.push(gbtn); this.cols.push(col);

                // Saved with the patch like any other control: P1..P16 (pitch), G1..G16 (gate)
                this.controls['P' + (i + 1)] = {
                    kind: 'knob', get: () => this.pitch[i],
                    set: (v) => this.setPitch(i, v), reset: () => this.setPitch(i, 0)
                };
                this.controls['G' + (i + 1)] = {
                    kind: 'select', get: () => (this.gate[i] ? 'on' : 'off'),
                    set: (v) => { if (v === 'on' || v === 'off') this.setGateStep(i, v === 'on'); },
                    reset: () => this.setGateStep(i, true)
                };
            }
            content.appendChild(steps);

            // --- transport and parameters ---
            const row = document.createElement('div');
            row.className = 'seq-row';

            const run = document.createElement('button');
            run.className = 'btn btn-small seq-run';
            run.type = 'button';
            run.textContent = 'RUN';
            run.addEventListener('click', () => { initAudioContext(); this.running ? this.stop() : this.start(); });
            this.runBtn = run;
            row.appendChild(run);

            row.appendChild(this.createKnobElement('TEMPO (BPM)', 40, 240, 120, 1, (v) => { this.tempo = v; }));
            row.appendChild(this.createKnobElement('STEPS', 1, N, N, 1, (v) => { this.length = v; this.refreshSteps(); }));
            row.appendChild(this.createKnobElement('GATE LEN', 0.1, 0.95, 0.5, 0.01, (v) => { this.gateLength = v; }));

            const sel = document.createElement('div');
            sel.className = 'seq-selects';
            const mkSelect = (label, options, def, apply) => {
                const g = document.createElement('div');
                g.className = 'control-group';
                g.innerHTML = `<span class="control-label">${label}</span>`;
                const select = document.createElement('select');
                select.className = 'module-select';
                select.innerHTML = options.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
                select.addEventListener('change', (e) => apply(e.target.value));
                this.registerSelectControl(label, select, def, apply);
                g.appendChild(this.segmented(select, label));
                return g;
            };
            sel.appendChild(mkSelect('RATE', [['1', '1/4'], ['2', '1/8'], ['4', '1/16']], '4', (v) => { this.division = parseInt(v, 10); }));
            sel.appendChild(mkSelect('KEY TRANSPOSE', [['on', 'ON'], ['off', 'OFF']], 'on', (v) => {
                this.keyTrans = v === 'on';
                if (!this.keyTrans) this.transpose = 0;
            }));
            row.appendChild(sel);
            content.appendChild(row);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('pitchOut'));
            jacksRow.appendChild(this.createJackElement('gateOut'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
            this.refreshSteps();
        }

        showReadout(i) {
            if (i < 0) { this.readout.textContent = ''; return; }
            const p = this.pitch[i];
            this.readout.textContent = `STEP ${i + 1}: ${SequencerModule.noteName(p)}${this.gate[i] ? '' : ' (REST)'}`;
        }

        // Redraws every column (pitch bar, gate lamp, steps outside the sequence length)
        refreshSteps() {
            if (!this.bars) return;
            const MIN = SequencerModule.MIN, MAX = SequencerModule.MAX;
            for (let i = 0; i < SequencerModule.STEPS; i++) {
                const t = (this.pitch[i] - MIN) / (MAX - MIN);
                this.bars[i].firstChild.style.height = `${(t * 100).toFixed(1)}%`;
                this.bars[i].style.setProperty('--zero', `${(((0 - MIN) / (MAX - MIN)) * 100).toFixed(1)}%`);
                this.bars[i].setAttribute('aria-valuenow', String(this.pitch[i]));
                this.bars[i].title = SequencerModule.noteName(this.pitch[i]);
                this.gateBtns[i].classList.toggle('on', this.gate[i]);
                this.cols[i].classList.toggle('out-of-range', i >= this.length);
            }
        }

        setPitch(i, v) {
            if (!Number.isFinite(v)) return;
            v = Math.max(SequencerModule.MIN, Math.min(SequencerModule.MAX, Math.round(v)));
            this.pitch[i] = v;
            this.refreshSteps();
            if (this.readout && this.readout.textContent) this.showReadout(i);
        }

        setGateStep(i, on) {
            this.gate[i] = !!on;
            this.refreshSteps();
        }

        // Key pressed on the keyboard (note index relative to C4): transposes the sequence
        keyOn(noteIndex) {
            if (!this.keyTrans) return;
            this.transpose = noteIndex;
            if (this.running) this.applyPitch();
        }

        // Pitch CV: step pitch + transposition + keyboard octave shift + pitch bend, 1 V/octave
        applyPitch() {
            const kbd = state.modules['kbd1'];
            const bend = kbd ? kbd.bend : 0;
            const idx = this.currentPitch + this.transpose + state.octaveOffset * 12 + bend;
            this.cvPitchSource.offset.setValueAtTime(idx / 12.0, state.audioCtx.currentTime);
        }

        setGate(active) {
            if (this.gateOn === active) return;
            this.gateOn = active;
            this.gateTargets.forEach(t => {
                if (typeof t.triggerGate === 'function') t.triggerGate(active);
            });
        }

        start() {
            if (this.running) return;
            this.running = true;
            this.step = 0;
            this.nextTime = state.audioCtx.currentTime;
            this.runBtn.textContent = 'STOP';
            this.runBtn.classList.add('is-running');
            this.tick();
        }

        stop() {
            this.running = false;
            clearTimeout(this.timer);
            clearTimeout(this.gateTimer);
            this.setGate(false);
            if (this.runBtn) {
                this.runBtn.textContent = 'RUN';
                this.runBtn.classList.remove('is-running');
            }
            if (this.cols) this.cols.forEach(c => c.classList.remove('playing'));
        }

        tick() {
            if (!this.running) return;
            const i = this.step % this.length;
            this.cols.forEach((c, k) => c.classList.toggle('playing', k === i));

            const dur = 60 / this.tempo / this.division;
            clearTimeout(this.gateTimer);
            if (this.gate[i]) {
                this.currentPitch = this.pitch[i];
                this.applyPitch();
                this.setGate(true);
                this.gateTimer = setTimeout(() => this.setGate(false), dur * this.gateLength * 1000);
            } else {
                this.setGate(false); // rest
            }
            this.step = i + 1;

            // Next step on an exact grid; if the page was throttled and time was lost, resynchronise
            const now = state.audioCtx.currentTime;
            this.nextTime += dur;
            if (this.nextTime < now) this.nextTime = now + dur;
            this.timer = setTimeout(() => this.tick(), Math.max(0, (this.nextTime - now) * 1000));
        }
    }

    // ==========================================================================
    // 4. PATCH & CABLE SYSTEM
    // ==========================================================================

    // Coordinates are relative to the origin of the cables' SVG (edge of the rack padding),
    // not to the outer edge of the rack: the rack has a 3 px border that would otherwise offset the cables.
    function getJackCoordinates(jackElement) {
        const svgRect = document.getElementById('cable-canvas').getBoundingClientRect();
        const jackRect = jackElement.getBoundingClientRect();
        // The page may be scaled (state.scale): screen distances are converted to interface pixels
        return {
            x: (jackRect.left + jackRect.width / 2 - svgRect.left) / state.scale,
            y: (jackRect.top + jackRect.height / 2 - svgRect.top) / state.scale
        };
    }

    function isJackCompatible(sourceType, targetType) {
        if (sourceType === CONFIG.jackTypes.AUDIO_OUT && targetType === CONFIG.jackTypes.AUDIO_IN) return true;
        if (sourceType === CONFIG.jackTypes.CV_OUT && targetType === CONFIG.jackTypes.CV_IN) return true;
        if (sourceType === CONFIG.jackTypes.GATE_OUT && targetType === CONFIG.jackTypes.GATE_IN) return true;
        return false;
    }

    function getSignalCategory(type) {
        if (type.startsWith('AUDIO')) return 'AUDIO';
        if (type.startsWith('CV')) return 'CV';
        return 'GATE';
    }

    // Normalizes the direction: returns { src, dest } with src = output and dest = input,
    // regardless of the order in which the user dragged the cable. null if incompatible.
    function resolveEndpoints(aModuleId, aJackId, bModuleId, bJackId) {
        const a = { moduleId: aModuleId, jackId: aJackId };
        const b = { moduleId: bModuleId, jackId: bJackId };
        const aType = state.modules[aModuleId].jacks[aJackId].type;
        const bType = state.modules[bModuleId].jacks[bJackId].type;

        if (isJackCompatible(aType, bType)) return { src: a, dest: b };
        if (isJackCompatible(bType, aType)) return { src: b, dest: a };
        return null;
    }

    function connectPatch(aModuleId, aJackId, bModuleId, bJackId) {
        const endpoints = resolveEndpoints(aModuleId, aJackId, bModuleId, bJackId);
        if (!endpoints) return false;

        const srcModuleId = endpoints.src.moduleId;
        const srcJackId = endpoints.src.jackId;
        const destModuleId = endpoints.dest.moduleId;
        const destJackId = endpoints.dest.jackId;

        const srcModule = state.modules[srcModuleId];
        const destModule = state.modules[destModuleId];
        const srcJack = srcModule.jacks[srcJackId];
        const destJack = destModule.jacks[destJackId];

        // Check whether the connection already exists
        const exists = state.patches.some(p => 
            p.srcModuleId === srcModuleId && p.srcJackId === srcJackId &&
            p.destModuleId === destModuleId && p.destJackId === destJackId
        );
        if (exists) return false;

        // A sync loop (VCO A syncs VCO B which syncs VCO A) would be a cycle without delay in the
        // audio graph, which Web Audio silences: it is rejected
        if (srcJackId === 'syncOut' && destJackId === 'syncIn') {
            const seen = new Set();
            const reaches = (from, target) => {
                if (from === target) return true;
                if (seen.has(from)) return false;
                seen.add(from);
                return state.patches.some(p => p.srcModuleId === from && p.srcJackId === 'syncOut' &&
                    p.destJackId === 'syncIn' && reaches(p.destModuleId, target));
            };
            if (reaches(destModuleId, srcModuleId)) return false;
        }

        // AudioNode or logic gate connection
        if (srcJack.type === CONFIG.jackTypes.GATE_OUT) {
            srcJack.audioNode.connectGate(destJack.audioNode);
        } else {
            srcJack.audioNode.connect(destJack.audioNode);
        }

        // Mark the jack graphically
        srcJack.element.classList.add('connected');
        destJack.element.classList.add('connected');

        // Add to the patch registry
        const patch = {
            id: `patch-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            srcModuleId,
            srcJackId,
            destModuleId,
            destJackId,
            category: getSignalCategory(srcJack.type)
        };
        state.patches.push(patch);

        renderCables();
        tutorialRefresh();
        scheduleAutosave();
        return true;
    }

    function disconnectPatch(patchId) {
        const idx = state.patches.findIndex(p => p.id === patchId);
        if (idx === -1) return;

        const patch = state.patches[idx];
        const srcModule = state.modules[patch.srcModuleId];
        const destModule = state.modules[patch.destModuleId];
        const srcJack = srcModule.jacks[patch.srcJackId];
        const destJack = destModule.jacks[patch.destJackId];

        // Web Audio disconnection
        try {
            if (srcJack.type === CONFIG.jackTypes.GATE_OUT) {
                srcJack.audioNode.disconnectGate(destJack.audioNode);
            } else {
                srcJack.audioNode.disconnect(destJack.audioNode);
            }
        } catch (e) {
            console.warn('Audio node disconnection:', e);
        }

        state.patches.splice(idx, 1);
        tutorialRefresh();
        scheduleAutosave();

        // Update the jacks' visual state if they have no other cables
        [ { m: srcModule, j: srcJack, id: patch.srcJackId }, { m: destModule, j: destJack, id: patch.destJackId } ].forEach(item => {
            const hasOther = state.patches.some(p => 
                (p.srcModuleId === item.m.id && p.srcJackId === item.id) ||
                (p.destModuleId === item.m.id && p.destJackId === item.id)
            );
            if (!hasOther) {
                item.j.element.classList.remove('connected');
            }
        });

        renderCables();
    }

    // ==========================================================================
    // 5. CABLE RENDERER (SVG BEZIER)
    // ==========================================================================

    // Control points of the curve: soft, "gravitational" downwards
    function getBezierControls(p1, p2) {
        const dx = Math.abs(p2.x - p1.x);
        const dy = Math.abs(p2.y - p1.y);
        const slack = Math.max(dy * 0.5, Math.min(dx * 0.5, 150)) + 40;

        // The curve lies within the hull of its control points: they are limited to the visible area,
        // so the cable does not leave the rack (and is not clipped) below the bottom row.
        const svg = document.getElementById('cable-canvas');
        const maxY = svg && svg.clientHeight ? svg.clientHeight - 4 : Infinity;
        return {
            c1: { x: p1.x, y: Math.min(p1.y + slack, Math.max(p1.y, maxY)) },
            c2: { x: p2.x, y: Math.min(p2.y + slack, Math.max(p2.y, maxY)) }
        };
    }

    function drawBezierPath(p1, p2) {
        const { c1, c2 } = getBezierControls(p1, p2);
        return `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;
    }

    // Minimum distance between the point (x, y) and the cable, sampling the cubic Bézier in segments
    function distanceToCable(p1, p2, x, y) {
        const { c1, c2 } = getBezierControls(p1, p2);
        const SEGMENTS = 40;
        const pointAt = (t) => {
            const u = 1 - t;
            return {
                x: u * u * u * p1.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p2.x,
                y: u * u * u * p1.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p2.y
            };
        };

        let best = Infinity;
        let a = pointAt(0);
        for (let i = 1; i <= SEGMENTS; i++) {
            const b = pointAt(i / SEGMENTS);
            const abx = b.x - a.x;
            const aby = b.y - a.y;
            const len2 = abx * abx + aby * aby;
            let t = len2 === 0 ? 0 : ((x - a.x) * abx + (y - a.y) * aby) / len2;
            t = Math.max(0, Math.min(1, t));
            best = Math.min(best, Math.hypot(x - (a.x + t * abx), y - (a.y + t * aby)));
            a = b;
        }
        return best;
    }

    // Returns the id of the cable nearest to the pointer within the tolerance (px), or null.
    // Cables do not receive pointer events (they must not cover knobs and selects),
    // so hover and double-click use this geometric test.
    function findCableAt(clientX, clientY, tolerance = 7) {
        const svgRect = document.getElementById('cable-canvas').getBoundingClientRect();
        const x = (clientX - svgRect.left) / state.scale;
        const y = (clientY - svgRect.top) / state.scale;

        let bestId = null;
        let bestDist = tolerance;
        state.patches.forEach(patch => {
            const p1 = getJackCoordinates(state.modules[patch.srcModuleId].jacks[patch.srcJackId].element);
            const p2 = getJackCoordinates(state.modules[patch.destModuleId].jacks[patch.destJackId].element);
            const d = distanceToCable(p1, p2, x, y);
            if (d <= bestDist) {
                bestDist = d;
                bestId = patch.id;
            }
        });
        return bestId;
    }

    function renderCables() {
        const svg = document.getElementById('cable-canvas');
        svg.innerHTML = ''; // Clear SVG

        // Render permanent cables
        state.patches.forEach(patch => {
            const srcJackEl = state.modules[patch.srcModuleId].jacks[patch.srcJackId].element;
            const destJackEl = state.modules[patch.destModuleId].jacks[patch.destJackId].element;

            const p1 = getJackCoordinates(srcJackEl);
            const p2 = getJackCoordinates(destJackEl);

            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', drawBezierPath(p1, p2));
            path.setAttribute('stroke', CONFIG.cableColors[patch.category]);
            path.setAttribute('stroke-width', '5');
            path.setAttribute('fill', 'none');
            path.setAttribute('stroke-linecap', 'round');
            path.setAttribute('filter', 'drop-shadow(0px 4px 4px rgba(0,0,0,0.6))');
            path.dataset.patchId = patch.id;

            // Double-click to remove the cable is handled by setupInteractionListeners (geometric hit test)
            if (patch.id === state.hoverPatchId) path.classList.add('cable-hover');
            if (TUT.hintPatches.has(patch.id)) path.classList.add('cable-hint');

            svg.appendChild(path);
        });

        // Render the cable being dragged (D&D)
        if (state.dragCable) {
            const p1 = state.dragCable.startPos;
            const p2 = state.dragCable.currentPos;

            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', drawBezierPath(p1, p2));
            path.setAttribute('stroke', CONFIG.cableColors[state.dragCable.category]);
            path.setAttribute('stroke-width', '4');
            path.setAttribute('stroke-dasharray', '6,4');
            path.setAttribute('fill', 'none');
            path.setAttribute('stroke-linecap', 'round');

            svg.appendChild(path);
        }
    }

    // ==========================================================================
    // 6. INTERACTIVE DRAG & DROP (JACKS & MODULES)
    // ==========================================================================

    function setupInteractionListeners() {
        const rack = document.getElementById('rack-viewport');

        // --- JACK INTERACTION (PULL CABLE) ---
        // With touch the pointer stays "captured" by the starting element, so on release
        // e.target is not the jack under the finger: the jack is found with elementsFromPoint.
        function jackFromPoint(x, y) {
            const stack = document.elementsFromPoint(x, y);
            for (const el of stack) {
                const jack = el.closest ? el.closest('.jack') : null;
                if (jack) return jack;
            }
            return null;
        }

        // Highlights the jacks the dragged cable can connect to (in either direction)
        function markCompatibleJacks(srcModuleId, srcJackId, on) {
            document.querySelectorAll('.jack.jack-compatible').forEach(el => el.classList.remove('jack-compatible'));
            if (!on) return;
            Object.values(state.modules).forEach(mod => {
                Object.values(mod.jacks).forEach(jack => {
                    if (mod.id === srcModuleId && jack.id === srcJackId) return;
                    if (resolveEndpoints(srcModuleId, srcJackId, mod.id, jack.id)) {
                        jack.element.classList.add('jack-compatible');
                    }
                });
            });
        }

        function flashRejectedJack(jackEl) {
            jackEl.classList.remove('jack-rejected');
            void jackEl.offsetWidth; // restart the animation
            jackEl.classList.add('jack-rejected');
            setTimeout(() => jackEl.classList.remove('jack-rejected'), 500);
        }

        rack.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const jackEl = e.target.closest('.jack');
            if (!jackEl) return;

            e.stopPropagation();
            const moduleId = jackEl.dataset.moduleId;
            const jackId = jackEl.dataset.jackId;
            const jackData = state.modules[moduleId].jacks[jackId];

            const startPos = getJackCoordinates(jackEl);

            state.dragCable = {
                srcModuleId: moduleId,
                srcJackId: jackId,
                srcJackData: jackData,
                category: getSignalCategory(jackData.type),
                startPos,
                currentPos: { ...startPos },
                startClient: { x: e.clientX, y: e.clientY },
                moved: false
            };

            markCompatibleJacks(moduleId, jackId, true);

            document.addEventListener('pointermove', onCablePointerMove);
            document.addEventListener('pointerup', onCablePointerUp);
            document.addEventListener('pointercancel', onCablePointerCancel);
        });

        function onCablePointerMove(e) {
            if (!state.dragCable) return;

            // 4 px threshold: a plain click (or a double-click on a cable near the jack)
            // must not start the drag nor regenerate the SVG elements
            if (!state.dragCable.moved) {
                const d = Math.hypot(e.clientX - state.dragCable.startClient.x, e.clientY - state.dragCable.startClient.y);
                if (d < 4) return;
                state.dragCable.moved = true;
            }

            const svgRect = document.getElementById('cable-canvas').getBoundingClientRect();
            state.dragCable.currentPos = {
                x: (e.clientX - svgRect.left) / state.scale,
                y: (e.clientY - svgRect.top) / state.scale
            };
            requestAnimationFrame(renderCables);
        }

        function endCableDrag() {
            const wasMoved = state.dragCable && state.dragCable.moved;
            if (state.dragCable) {
                markCompatibleJacks(state.dragCable.srcModuleId, state.dragCable.srcJackId, false);
            }
            state.dragCable = null;
            document.removeEventListener('pointermove', onCablePointerMove);
            document.removeEventListener('pointerup', onCablePointerUp);
            document.removeEventListener('pointercancel', onCablePointerCancel);
            if (wasMoved) renderCables();
        }

        function onCablePointerCancel() {
            endCableDrag();
        }

        function onCablePointerUp(e) {
            if (!state.dragCable) return;

            if (state.dragCable.moved) {
                const targetJackEl = jackFromPoint(e.clientX, e.clientY);
                if (targetJackEl) {
                    const destModuleId = targetJackEl.dataset.moduleId;
                    const destJackId = targetJackEl.dataset.jackId;
                    const { srcModuleId, srcJackId } = state.dragCable;

                    const sameJack = destModuleId === srcModuleId && destJackId === srcJackId;
                    if (!sameJack) {
                        if (resolveEndpoints(srcModuleId, srcJackId, destModuleId, destJackId)) {
                            connectPatch(srcModuleId, srcJackId, destModuleId, destJackId);
                        } else {
                            flashRejectedJack(targetJackEl);
                        }
                    }
                }
            }

            endCableDrag();
        }

        // --- CABLE INTERACTION: HOVER AND REMOVAL ---
        // Cables have pointer-events: none, so they do not block the knobs, selects and jacks they pass over.
        // Highlighting and removal (double-click) rely on findCableAt, which measures the distance
        // from the cable. On controls (jacks, knobs, selects) double-click keeps its meaning
        // (e.g. knob reset) and does not remove cables.
        const CONTROL_SELECTOR = '.jack, .knob-container, select, .seq-bar, .seq-gate';
        state.hoverPatchId = null;
        let hoverFrame = 0;

        function setHoveredCable(patchId) {
            if (state.hoverPatchId === patchId) return;
            state.hoverPatchId = patchId;
            document.querySelectorAll('#cable-canvas path.cable-hover').forEach(p => p.classList.remove('cable-hover'));
            if (patchId) {
                const path = document.querySelector(`#cable-canvas path[data-patch-id="${patchId}"]`);
                if (path) path.classList.add('cable-hover');
            }
        }

        rack.addEventListener('pointermove', (e) => {
            if (state.dragCable || e.pointerType === 'touch' || hoverFrame) return;
            const { clientX, clientY } = e;
            const overControl = !!e.target.closest(CONTROL_SELECTOR);
            hoverFrame = requestAnimationFrame(() => {
                hoverFrame = 0;
                setHoveredCable(overControl ? null : findCableAt(clientX, clientY));
            });
        });

        rack.addEventListener('pointerleave', () => setHoveredCable(null));

        rack.addEventListener('dblclick', (e) => {
            if (e.target.closest(CONTROL_SELECTOR)) return;
            const patchId = findCableAt(e.clientX, e.clientY);
            if (patchId) {
                setHoveredCable(null);
                disconnectPatch(patchId);
            }
        });

        // --- MOVING MODULES: drag by the title bar and release on a slot ---
        // Empty slot: the module moves there. Occupied slot: the two modules swap places.
        rack.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const header = e.target.closest('.module-header');
            if (!header) return;
            const panel = header.closest('.module-panel');
            const moduleId = panel.id.replace('module-', '');
            const module = state.modules[moduleId];
            if (module.fixed) return; // fixed modules (the SEQUENCER) are not movable
            e.preventDefault();

            const startX = e.clientX;
            const startY = e.clientY;
            const initialX = module.x;
            const initialY = module.y;
            let targetSlot = state.slots.indexOf(moduleId);

            panel.classList.add('dragging');
            const marker = document.createElement('div');
            marker.className = 'slot-marker';
            marker.style.width = `${panel.offsetWidth}px`;
            marker.style.height = `${panel.offsetHeight}px`;
            rack.appendChild(marker);
            const placeMarker = () => {
                const pos = slotPosition(targetSlot);
                marker.style.left = `${pos.x}px`;
                marker.style.top = `${pos.y}px`;
            };
            placeMarker();

            const onModuleMove = (moveEv) => {
                const maxX = Math.max(0, rack.clientWidth - panel.offsetWidth);
                const maxY = Math.max(0, rack.clientHeight - panel.offsetHeight);
                const newX = Math.max(0, Math.min(maxX, initialX + (moveEv.clientX - startX) / state.scale));
                const newY = Math.max(0, Math.min(maxY, initialY + (moveEv.clientY - startY) / state.scale));
                panel.style.left = `${newX}px`;
                panel.style.top = `${newY}px`;
                const slot = nearestSlot(newX + panel.offsetWidth / 2, newY + panel.offsetHeight / 2, panel);
                if (slot !== targetSlot) {
                    targetSlot = slot;
                    placeMarker();
                }
                renderCables();
            };

            const onModuleUp = () => {
                document.removeEventListener('pointermove', onModuleMove);
                document.removeEventListener('pointerup', onModuleUp);
                document.removeEventListener('pointercancel', onModuleUp);
                marker.remove();
                panel.classList.remove('dragging');
                moveToSlot(moduleId, targetSlot);
                renderCables();
            };

            document.addEventListener('pointermove', onModuleMove);
            document.addEventListener('pointerup', onModuleUp);
            document.addEventListener('pointercancel', onModuleUp);
        });
    }

    // ==========================================================================
    // 7. KEYBOARD CONTROLLER (VIRTUAL & PHYSICAL)
    // ==========================================================================

    // --- ON-SCREEN PITCH AND MODULATION WHEELS ---
    // A wheel seen from above: a cylinder whose axis runs left to right, so the ridges are horizontal lines
    // that are far apart in the middle and crowd together near the top and bottom edge.
    // Dragging up/down turns it; the ridges scroll accordingly.
    function createWheel(canvas, opts) {
        const { min, max, rest, pxFull, spring, onInput } = opts;
        const TRAVEL = 2.0;                  // total rotation over the full range, in radians (~115 degrees)
        const RIDGE_STEP = (Math.PI * 2) / 40; // one ridge every 9 degrees of the cylinder
        const cssW = canvas.clientWidth || 30, cssH = canvas.clientHeight || 82;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        const g = canvas.getContext('2d');
        if (!g) return { set() {} }; // no 2D canvas available: the knob in the KEYBOARD module still works
        g.scale(dpr, dpr);

        let value = rest;
        let springFrame = 0;

        function draw() {
            const phase = ((value - (min + max) / 2) / (max - min)) * TRAVEL;
            const R = cssH / 2;
            g.clearRect(0, 0, cssW, cssH);

            // Body: lit in the middle, dark towards the edges where the surface turns away
            const body = g.createLinearGradient(0, 0, 0, cssH);
            body.addColorStop(0, '#050505');
            body.addColorStop(0.5, '#4a4a4a');
            body.addColorStop(1, '#050505');
            g.fillStyle = body;
            g.fillRect(0, 0, cssW, cssH);

            // Ridges: angle theta on the cylinder -> height y = R * sin(theta) (only the near half is visible)
            for (let k = 0; k < 40; k++) {
                let theta = k * RIDGE_STEP + phase;
                theta = ((theta + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; // -PI..PI
                const c = Math.cos(theta);
                if (c <= 0.04) continue;
                const y = R - (R - 1) * Math.sin(theta);
                g.fillStyle = `rgba(0,0,0,${(0.35 + 0.6 * c).toFixed(2)})`;
                g.fillRect(0, y - 0.5, cssW, 1.2);
                g.fillStyle = `rgba(255,255,255,${(0.28 * c * c).toFixed(2)})`;
                g.fillRect(0, y + 0.7, cssW, 0.8);
            }

            // Side shading
            const side = g.createLinearGradient(0, 0, cssW, 0);
            side.addColorStop(0, 'rgba(0,0,0,0.55)');
            side.addColorStop(0.18, 'rgba(0,0,0,0)');
            side.addColorStop(0.82, 'rgba(0,0,0,0)');
            side.addColorStop(1, 'rgba(0,0,0,0.55)');
            g.fillStyle = side;
            g.fillRect(0, 0, cssW, cssH);
        }

        // Redraws only (no onInput): used when the value comes from somewhere else (knob, MIDI, patch)
        function set(v) {
            value = Math.max(min, Math.min(max, v));
            draw();
        }

        function input(v) {
            v = Math.max(min, Math.min(max, v));
            set(v);
            onInput(v);
        }

        function springBack() {
            cancelAnimationFrame(springFrame);
            const from = value, t0 = performance.now(), dur = 140;
            const step = (now) => {
                const t = Math.min(1, (now - t0) / dur);
                input(from + (rest - from) * (1 - Math.pow(1 - t, 3)));
                if (t < 1) springFrame = requestAnimationFrame(step);
            };
            springFrame = requestAnimationFrame(step);
        }

        let dragging = false, startY = 0, startV = 0;
        canvas.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            cancelAnimationFrame(springFrame);
            dragging = true; startY = e.clientY; startV = value;
            canvas.setPointerCapture(e.pointerId);
        });
        canvas.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            input(startV + ((startY - e.clientY) / pxFull) * (max - min)); // drag up = increase
        });
        const release = () => {
            if (!dragging) return;
            dragging = false;
            if (spring) springBack();
        };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);

        if (!spring) {
            canvas.addEventListener('dblclick', () => input(rest));
            canvas.tabIndex = 0;
            canvas.setAttribute('role', 'slider');
            canvas.addEventListener('wheel', (e) => {
                e.preventDefault();
                if (e.deltaY === 0) return;
                input(value + (e.deltaY < 0 ? 1 : -1) * (max - min) * (e.shiftKey ? 0.006 : 0.03));
                scheduleAutosave();
            }, { passive: false });
            canvas.addEventListener('keydown', (e) => {
                const f = e.shiftKey ? 0.004 : 0.02;
                let v = null;
                if (e.key === 'ArrowUp' || e.key === 'ArrowRight') v = value + (max - min) * f;
                else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') v = value - (max - min) * f;
                else if (e.key === 'Home') v = min;
                else if (e.key === 'End') v = max;
                if (v === null) return;
                e.preventDefault();
                input(v);
                scheduleAutosave();
            });
        }

        draw();
        return { set };
    }

    function initWheels() {
        const pitchCanvas = document.getElementById('wheel-pitch');
        const modCanvas = document.getElementById('wheel-mod');
        if (!pitchCanvas || !modCanvas) return;

        // PITCH: -1..1 = -2..+2 semitones (the same range as the MIDI pitch wheel); springs back to the centre
        wheels.pitch = createWheel(pitchCanvas, {
            min: -1, max: 1, rest: 0, pxFull: 90, spring: true,
            onInput: (v) => {
                const kbd = state.modules['kbd1'];
                if (kbd) kbd.setBend(v * 2);
            }
        });

        // MOD: 0..1, stays where it is left; it drives the MOD WHEEL knob of the KEYBOARD module
        wheels.mod = createWheel(modCanvas, {
            min: 0, max: 1, rest: 0, pxFull: 90, spring: false,
            onInput: (v) => {
                const kbd = state.modules['kbd1'];
                if (kbd) kbd.setControl('MOD WHEEL', Math.round(v * 100) / 100);
            }
        });
        modCanvas.setAttribute('aria-label', 'Modulation wheel');
        modCanvas.setAttribute('aria-valuemin', '0');
        modCanvas.setAttribute('aria-valuemax', '1');

        // Shows the current state of the module (autosave restore, presets, MIDI)
        const kbd = state.modules['kbd1'];
        if (kbd) {
            wheels.mod.set(kbd.controls['MOD WHEEL'] ? kbd.controls['MOD WHEEL'].get() : 0);
            wheels.pitch.set(kbd.bend / 2);
        }
    }

    // Keys of the virtual keyboard: 2 octaves (24 keys) in the tall layout, 3 octaves (36 keys) in the wide one,
    // where the chassis is wide enough. The width of a white key is always 64.3 px.
    let keyboardReady = false;
    const kbPointers = new Map(); // pointerId -> index of the key held by that finger or mouse (null: outside the keys)
    let keyCount = 24;
    function buildKeys() {
        const kbContainer = document.getElementById('virtual-keyboard');
        if (!kbContainer || !keyboardReady) return;
        // notes held with the mouse or the finger are released before the keys are rebuilt
        [...state.activeNotes].forEach(n => triggerNoteOff(n));
        kbPointers.clear();
        kbContainer.innerHTML = '';
        const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        const totalKeys = keyCount;
        const whiteTotal = totalKeys / 12 * 7;
        kbContainer.style.flexBasis = `${Math.round(whiteTotal * 900 / 14)}px`;
        let whiteKeyCount = 0;

        for (let i = 0; i < totalKeys; i++) {
            const noteName = notes[i % 12];
            const isBlack = noteName.includes('#');

            const keyEl = document.createElement('div');
            keyEl.dataset.noteIndex = i;

            if (!isBlack) {
                keyEl.className = 'key-white';
                whiteKeyCount++;
            } else {
                keyEl.className = 'key-black';
                // The black key is centred on the boundary between the preceding and the following white key:
                // whiteKeyCount = white keys already created, so the boundary is at whiteKeyCount/whiteTotal of the width.
                // The horizontal centring (translateX(-50%)) is in style.css.
                keyEl.style.left = `${whiteKeyCount * (100 / whiteTotal)}%`;
                keyEl.style.width = `${3.2 * 14 / whiteTotal}%`; // always about 29 px
            }

            kbContainer.appendChild(keyEl);
        }
    }

    function initKeyboard() {
        const kbContainer = document.getElementById('virtual-keyboard');
        kbContainer.innerHTML = '';

        keyboardReady = true;
        buildKeys();

        // Mouse and touch: a finger or the mouse button held down can slide over the keys (glissando).
        // Moving onto a new key presses it BEFORE the old one is released, as a finger does on a physical
        // keyboard, so the result follows the note priority: LAST and HIGH going up (or LOW going down) take
        // the new note with a new gate; in the other direction the new key does not win until the old one is
        // released, and then the pitch passes to it without a new gate (legato).
        const keyAtPoint = (x, y) => {
            const el = document.elementFromPoint(x, y);
            const k = el && el.closest ? el.closest('[data-note-index]') : null;
            return k && kbContainer.contains(k) ? Number(k.dataset.noteIndex) : null;
        };
        const slideTo = (id, next) => {
            const cur = kbPointers.get(id);
            if (cur === next) return;
            if (next !== null) { initAudioContext(); triggerNoteOn(next); }
            kbPointers.set(id, next);
            if (cur !== null && cur !== undefined) triggerNoteOff(cur);
        };
        kbContainer.addEventListener('pointerdown', (e) => {
            const k = keyAtPoint(e.clientX, e.clientY);
            if (k === null) return;
            e.preventDefault();
            kbPointers.set(e.pointerId, null);
            slideTo(e.pointerId, k);
        });
        kbContainer.addEventListener('pointermove', (e) => {
            if (!kbPointers.has(e.pointerId)) return;
            if (e.pointerType === 'mouse' && e.buttons === 0) { slideTo(e.pointerId, null); kbPointers.delete(e.pointerId); return; }
            slideTo(e.pointerId, keyAtPoint(e.clientX, e.clientY));
        });
        const endPointer = (e) => {
            if (!kbPointers.has(e.pointerId)) return;
            slideTo(e.pointerId, null);
            kbPointers.delete(e.pointerId);
        };
        kbContainer.addEventListener('pointerup', endPointer);
        kbContainer.addEventListener('pointercancel', endPointer);
        // The mouse leaving the keyboard with the button down releases the note (touch keeps its capture and is handled by pointermove)
        kbContainer.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') endPointer(e); });

        // --- Physical PC keyboard ---
        // Physical keys pressed and accepted as notes: keyup is processed only for these,
        // so a keyup of an ignored key (focused select) does not release notes held with the mouse.
        const heldPhysicalKeys = new Set();

        function isTypingTarget(target) {
            return !!(target && target.closest && target.closest('select, input, textarea, [contenteditable="true"]'));
        }

        window.addEventListener('keydown', (e) => {
            if (e.repeat || !state.isStarted) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return; // do not intercept browser shortcuts
            if (isTypingTarget(e.target)) return;           // focused select/input: native type-ahead, no note
            const code = e.code;
            if (KEYMAP[code] !== undefined) {
                e.preventDefault(); // avoids, for example, Firefox quick find with ' or /
                heldPhysicalKeys.add(code);
                initAudioContext();
                triggerNoteOn(KEYMAP[code]);
            }
        });

        window.addEventListener('keyup', (e) => {
            if (!state.isStarted) return;
            const code = e.code;
            if (heldPhysicalKeys.has(code)) {
                heldPhysicalKeys.delete(code);
                triggerNoteOff(KEYMAP[code]);
            }
        });

        // After a choice in a <select> the focus is released, so the physical keyboard
        // plays notes again at once without further clicks
        document.addEventListener('change', (e) => {
            if (e.target && e.target.tagName === 'SELECT') e.target.blur();
        });

        // Octaves
        document.getElementById('btn-octave-down').addEventListener('click', () => {
            state.octaveOffset = Math.max(-2, state.octaveOffset - 1);
            document.getElementById('octave-display').innerText = `OCTAVE: ${4 + state.octaveOffset}`;
        });
        document.getElementById('btn-octave-up').addEventListener('click', () => {
            state.octaveOffset = Math.min(2, state.octaveOffset + 1);
            document.getElementById('octave-display').innerText = `OCTAVE: ${4 + state.octaveOffset}`;
        });
    }

    function triggerNoteOn(noteIndex) {
        TUT.noteSeen = true;
        tutorialRefresh();
        state.activeNotes.add(noteIndex);
        highlightKey(noteIndex, true);

        const kbdModule = state.modules['kbd1'];
        // With LOW or HIGH priority a key that does not win over the keys already held changes nothing
        const winner = kbdModule ? kbdModule.pickNote(state.activeNotes) : noteIndex;
        if (kbdModule && winner === noteIndex) {
            state.soundingNote = noteIndex;
            kbdModule.playNote(noteIndex + (state.octaveOffset * 12));
        }
        const arp = state.modules['arp1'];
        if (arp) arp.noteOn(noteIndex);
        const seq = state.modules['seq1'];
        if (seq && winner === noteIndex) seq.keyOn(noteIndex);
    }

    function triggerNoteOff(noteIndex) {
        const wasActive = state.activeNotes.delete(noteIndex);
        highlightKey(noteIndex, false);
        if (!wasActive) return; // release of a note that is not held (e.g. pointerleave): nothing to do

        const arp = state.modules['arp1'];
        if (arp) arp.noteOff(noteIndex);

        if (state.activeNotes.size === 0) {
            const kbdModule = state.modules['kbd1'];
            if (kbdModule) {
                kbdModule.stopNote();
            }
        } else if (noteIndex === state.soundingNote) {
            // The sounding key was released but others are held: the pitch passes to the one that wins by
            // priority, without a new gate (legato). Releasing a key that was not sounding changes nothing.
            const kbdModule = state.modules['kbd1'];
            const next = kbdModule ? kbdModule.pickNote(state.activeNotes) : null;
            if (kbdModule && next !== null) {
                state.soundingNote = next;
                kbdModule.setPitch(next + state.octaveOffset * 12);
                const seq = state.modules['seq1'];
                if (seq) seq.keyOn(next);
            }
        }
    }

    function highlightKey(noteIndex, active) {
        const keyEl = document.querySelector(`.virtual-keyboard [data-note-index="${noteIndex}"]`);
        if (keyEl) {
            if (active) keyEl.classList.add('active');
            else keyEl.classList.remove('active');
        }
    }

    // ==========================================================================
    // 8. PRESETS & INITIALIZATION
    // ==========================================================================

    function clearAllPatches() {
        // Disconnect all cables
        [...state.patches].forEach(p => disconnectPatch(p.id));
    }

    // Resets all knobs and selects to their initial values
    function resetAllControls() {
        Object.values(state.modules).forEach(m => m.resetControls());
    }

    function loadPreset(name) {
        clearAllPatches();
        resetAllControls(); // every preset starts from the initial values, so INIT is a true reset

        if (name === 'basic') {
            // BASIC SYNTH (Keyboard -> VCO -> VCF -> VCA -> OUT & ADSR -> VCA CV)
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
        } 
        else if (name === 'lfo-filter') {
            // LFO FILTER MODULATION
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('lfo1', 'out', 'vcf1', 'cvCutoff');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
        } 
        else if (name === 'vibrato') {
            // LFO VIBRATO (LFO -> VCO PITCH)
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('lfo1', 'out', 'vco1', 'cvMod');
            state.modules['lfo1'].setControl('RATE (HZ)', 5.5); // typical vibrato speed
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
        }
        else if (name === 'dual-vco') {
            // DUAL VCO: two oscillators with detune on VCO 2
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco2', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            state.modules['vco2'].setControl('DETUNE', 8);
            connectPatch('vco1', 'audioOut', 'mix1', 'in1');
            connectPatch('vco2', 'audioOut', 'mix1', 'in2');
            connectPatch('mix1', 'out', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
        }
        else if (name === 'filter-env') {
            // FILTER ENVELOPE: ADSR 2 -> ATT/OFFSET -> cutoff
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('kbd1', 'gateOut', 'adsr2', 'gateIn');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr2', 'envOut', 'att1', 'inA');
            connectPatch('att1', 'outA', 'vcf1', 'cvCutoff');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            state.modules['vcf1'].setControl('CUTOFF', 280);
            state.modules['vcf1'].setControl('RESONANCE', 6);
            state.modules['adsr2'].setControl('ATTACK', 0.01);
            state.modules['adsr2'].setControl('DECAY', 0.35);
            state.modules['adsr2'].setControl('SUSTAIN', 0.15);
            state.modules['adsr2'].setControl('RELEASE', 0.3);
        }
        else if (name === 'noise-delay') {
            // NOISE + DELAY: band-pass filtered noise, percussive, with echo
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('noise1', 'out', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'dly1', 'audioIn');
            connectPatch('dly1', 'audioOut', 'out1', 'audioIn');
            state.modules['vcf1'].setControl('TYPE', 'bandpass');
            state.modules['vcf1'].setControl('CUTOFF', 1800);
            state.modules['vcf1'].setControl('RESONANCE', 8);
            state.modules['adsr1'].setControl('ATTACK', 0.002);
            state.modules['adsr1'].setControl('DECAY', 0.15);
            state.modules['adsr1'].setControl('SUSTAIN', 0);
            state.modules['adsr1'].setControl('RELEASE', 0.1);
            state.modules['dly1'].setControl('TIME (MS)', 375);
            state.modules['dly1'].setControl('FEEDBACK', 0.5);
            state.modules['dly1'].setControl('MIX', 0.4);
        }
        else if (name === 'arpeggio') {
            // ARPEGGIO: held keys -> ARPEGGIATOR -> VCO / ADSR, then filter, VCA and delay
            connectPatch('arp1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('arp1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'dly1', 'audioIn');
            connectPatch('dly1', 'audioOut', 'out1', 'audioIn');
            state.modules['arp1'].setControl('PATTERN', 'updown');
            state.modules['arp1'].setControl('RATE', '4');
            state.modules['arp1'].setControl('HOLD', 'on'); // keys can be clicked one by one with the mouse
            state.modules['arp1'].setControl('TEMPO (BPM)', 110);
            state.modules['arp1'].setControl('OCTAVES', 2);
            state.modules['arp1'].setControl('GATE LEN', 0.4);
            state.modules['vcf1'].setControl('CUTOFF', 900);
            state.modules['vcf1'].setControl('RESONANCE', 4);
            state.modules['adsr1'].setControl('ATTACK', 0.005);
            state.modules['adsr1'].setControl('DECAY', 0.18);
            state.modules['adsr1'].setControl('SUSTAIN', 0.2);
            state.modules['adsr1'].setControl('RELEASE', 0.15);
            state.modules['dly1'].setControl('TIME (MS)', 375);
        }
        else if (name === 'sequence') {
            // SEQUENCE: SEQUENCER -> VCO / ADSR, then filter, VCA and delay. Press RUN on the SEQUENCER.
            connectPatch('seq1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('seq1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'dly1', 'audioIn');
            connectPatch('dly1', 'audioOut', 'out1', 'audioIn');
            const seq = state.modules['seq1'];
            const pitches = [-12, -12, 0, -12, -12, 0, -12, -9, -12, -12, 0, -12, -12, 3, -12, -7];
            const rests = [3, 11]; // steps (0-based) left silent
            pitches.forEach((p, i) => { seq.setControl('P' + (i + 1), p); seq.setControl('G' + (i + 1), rests.includes(i) ? 'off' : 'on'); });
            seq.setControl('TEMPO (BPM)', 118);
            seq.setControl('GATE LEN', 0.45);
            state.modules['vco1'].setControl('WAVEFORM', 'sawtooth');
            state.modules['vcf1'].setControl('CUTOFF', 700);
            state.modules['vcf1'].setControl('RESONANCE', 6);
            state.modules['adsr1'].setControl('ATTACK', 0.005);
            state.modules['adsr1'].setControl('DECAY', 0.2);
            state.modules['adsr1'].setControl('SUSTAIN', 0.1);
            state.modules['adsr1'].setControl('RELEASE', 0.1);
            state.modules['dly1'].setControl('TIME (MS)', 380);
            state.modules['dly1'].setControl('MIX', 0.2);
        }
        else if (name === 'moog-bass') {
            // MOOG BASS: two oscillators an octave down through the MIXER, ladder filter opened by an envelope
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco2', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('kbd1', 'gateOut', 'adsr2', 'gateIn');
            connectPatch('vco1', 'audioOut', 'mix1', 'in1');
            connectPatch('vco2', 'audioOut', 'mix1', 'in2');
            connectPatch('mix1', 'out', 'vcf1', 'audioIn');
            connectPatch('adsr2', 'envOut', 'vcf1', 'cvCutoff');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            state.modules['vco1'].setControl('OCTAVE', -1);
            state.modules['vco2'].setControl('OCTAVE', -1);
            state.modules['vco2'].setControl('WAVEFORM', 'square');
            state.modules['vco2'].setControl('DETUNE', 7);
            state.modules['mix1'].setControl('LEVEL 1', 0.6);
            state.modules['mix1'].setControl('LEVEL 2', 0.5);
            state.modules['vcf1'].setControl('TYPE', 'ladder'); // not offered (stays LOWPASS) without AudioWorklet
            state.modules['vcf1'].setControl('CUTOFF', 220);
            state.modules['vcf1'].setControl('RESONANCE', 9);
            state.modules['adsr1'].setControl('ATTACK', 0.003);
            state.modules['adsr1'].setControl('DECAY', 0.3);
            state.modules['adsr1'].setControl('SUSTAIN', 0.8);
            state.modules['adsr1'].setControl('RELEASE', 0.12);
            state.modules['adsr2'].setControl('ATTACK', 0.002);
            state.modules['adsr2'].setControl('DECAY', 0.25);
            state.modules['adsr2'].setControl('SUSTAIN', 0.15);
            state.modules['adsr2'].setControl('RELEASE', 0.2);
        }
        else if (name === 'sync-lead') {
            // SYNC LEAD: VCO 1 (master) resets VCO 2 (slave) at every period; a slow LFO sweeps the slave's pitch.
            // Only VCO 2 is heard, and its timbre changes with the ratio between the two frequencies.
            // Without AudioWorklet (no SYNC jacks) the slave is simply heard without sync.
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco2', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('kbd1', 'gateOut', 'adsr2', 'gateIn');
            if (state.modules['vco1'].jacks.syncOut) connectPatch('vco1', 'syncOut', 'vco2', 'syncIn');
            connectPatch('lfo1', 'out', 'vco2', 'cvPitch');
            connectPatch('vco2', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr2', 'envOut', 'vcf1', 'cvCutoff');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            state.modules['vco2'].setControl('OCTAVE', 1);
            state.modules['lfo1'].setControl('RATE (HZ)', 0.3);
            state.modules['lfo1'].setControl('AMOUNT', 0.6);
            state.modules['vcf1'].setControl('CUTOFF', 1800);
            state.modules['vcf1'].setControl('RESONANCE', 2);
            state.modules['adsr1'].setControl('ATTACK', 0.005);
            state.modules['adsr1'].setControl('DECAY', 0.3);
            state.modules['adsr1'].setControl('SUSTAIN', 0.85);
            state.modules['adsr1'].setControl('RELEASE', 0.25);
            state.modules['adsr2'].setControl('ATTACK', 0.005);
            state.modules['adsr2'].setControl('DECAY', 0.4);
            state.modules['adsr2'].setControl('SUSTAIN', 0.5);
            state.modules['adsr2'].setControl('RELEASE', 0.25);
        }
        else if (name === 'pwm-lead') {
            // PWM LEAD: pulse wave whose width is swept by a slow LFO, low-pass filter that follows the pitch
            // (KEY TRACK), so the brightness stays the same over the keyboard. Without the worklet (no PWM CV)
            // the oscillator is a plain square.
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('kbd1', 'gateOut', 'adsr2', 'gateIn');
            if (state.modules['vco1'].jacks.cvPwm) connectPatch('lfo1', 'out', 'vco1', 'cvPwm');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('kbd1', 'pitchOut', 'vcf1', 'keyCv');
            connectPatch('adsr2', 'envOut', 'vcf1', 'cvCutoff');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            state.modules['vco1'].setControl('SAW', 0);
            state.modules['vco1'].setControl('SQR', 1);
            state.modules['vco1'].setControl('PULSE W', 0.5);
            state.modules['lfo1'].setControl('RATE (HZ)', 0.6);
            state.modules['lfo1'].setControl('AMOUNT', 0.7);
            state.modules['vcf1'].setControl('CUTOFF', 700);
            state.modules['vcf1'].setControl('RESONANCE', 2);
            state.modules['vcf1'].setControl('KEY TRACK', 1);
            state.modules['adsr1'].setControl('ATTACK', 0.02);
            state.modules['adsr1'].setControl('SUSTAIN', 0.8);
            state.modules['adsr1'].setControl('RELEASE', 0.4);
            state.modules['adsr2'].setControl('ATTACK', 0.01);
            state.modules['adsr2'].setControl('DECAY', 0.5);
            state.modules['adsr2'].setControl('SUSTAIN', 0.3);
        }
        else if (name === 'three-vco') {
            // THREE VCO: a fat bass. VCO 1 and VCO 2 (saw, 7 cents apart) at the pitch of the note, VCO 3 (square) an
            // octave down, mixed and sent to the filter, which follows the keys
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco2', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco3', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('kbd1', 'gateOut', 'adsr2', 'gateIn');
            connectPatch('vco1', 'audioOut', 'mix1', 'in1');
            connectPatch('vco2', 'audioOut', 'mix1', 'in2');
            connectPatch('vco3', 'audioOut', 'mix1', 'in3');
            connectPatch('mix1', 'out', 'vcf1', 'audioIn');
            connectPatch('kbd1', 'pitchOut', 'vcf1', 'keyCv');
            connectPatch('adsr2', 'envOut', 'vcf1', 'cvCutoff');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            state.modules['vco1'].setControl('OCTAVE', -1);
            state.modules['vco2'].setControl('OCTAVE', -1);
            state.modules['vco2'].setControl('DETUNE', 7);
            state.modules['vco3'].setControl('WAVEFORM', 'square');
            state.modules['vco3'].setControl('OCTAVE', -2);
            state.modules['mix1'].setControl('LEVEL 1', 0.55);
            state.modules['mix1'].setControl('LEVEL 2', 0.55);
            state.modules['mix1'].setControl('LEVEL 3', 0.6);
            state.modules['vcf1'].setControl('CUTOFF', 500);
            state.modules['vcf1'].setControl('RESONANCE', 3);
            state.modules['vcf1'].setControl('KEY TRACK', 0.6);
            state.modules['adsr1'].setControl('ATTACK', 0.005);
            state.modules['adsr1'].setControl('DECAY', 0.4);
            state.modules['adsr1'].setControl('SUSTAIN', 0.7);
            state.modules['adsr1'].setControl('RELEASE', 0.2);
            state.modules['adsr2'].setControl('ATTACK', 0.005);
            state.modules['adsr2'].setControl('DECAY', 0.35);
            state.modules['adsr2'].setControl('SUSTAIN', 0.15);
            state.modules['adsr2'].setControl('RELEASE', 0.2);
        }
        else if (name === 'osc3-lfo') {
            // OSC 3 AS LFO: VCO 3 in the LOW range (sine, about 4 Hz) from CV OUT to the MOD CV of VCO 1: vibrato.
            // The PITCH CV of VCO 3 is left unconnected, so its rate does not follow the keys.
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            connectPatch('vco3', 'cvOut', 'vco1', 'cvMod');
            state.modules['vco3'].setControl('RANGE', 'lo');
            state.modules['vco3'].setControl('WAVEFORM', 'sine');
            state.modules['vco1'].setControl('MOD DEPTH (CENT)', 40);
            state.modules['vcf1'].setControl('CUTOFF', 3000);
        }
        else if (name === 'multi-wave') {
            // MULTI WAVE: VCO 1 = saw + square, VCO 2 = triangle + sine an octave down, slightly detuned, through the MIXER
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco2', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            connectPatch('vco1', 'audioOut', 'mix1', 'in1');
            connectPatch('vco2', 'audioOut', 'mix1', 'in2');
            connectPatch('mix1', 'out', 'vcf1', 'audioIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
            state.modules['vco1'].setControl('SAW', 0.7);
            state.modules['vco1'].setControl('SQR', 0.5);
            state.modules['vco2'].setControl('SAW', 0);
            state.modules['vco2'].setControl('TRI', 0.8);
            state.modules['vco2'].setControl('SINE', 0.6);
            state.modules['vco2'].setControl('OCTAVE', -1);
            state.modules['vco2'].setControl('DETUNE', 6);
            state.modules['mix1'].setControl('LEVEL 1', 0.6);
            state.modules['mix1'].setControl('LEVEL 2', 0.7);
            state.modules['vcf1'].setControl('CUTOFF', 2500);
            state.modules['adsr1'].setControl('ATTACK', 0.02);
            state.modules['adsr1'].setControl('RELEASE', 0.3);
        }
        // INIT = no cables connected
    }

    // Rack slot grid. Two layouts, chosen from the shape of the window (see chooseLayout):
    //  - 'tall': 7 columns x 3 rows (21 slots); the SEQUENCER is fixed over slots 14-15 (third row, left)
    //  - 'wide': 9 columns x 2 rows (18 slots); the SEQUENCER is fixed over slots 16-17 (second row, right)
    const LAYOUTS = {
        tall: {
            cols: 7, rows: 3, fixed: { seq1: 14 },
            slots: ['vco1', 'vco2', 'noise1', 'vcf1', 'vca1', 'dly1', 'out1',
                    'kbd1', 'arp1', 'adsr1', 'adsr2', 'lfo1', 'att1', 'mix1',
                    'seq1', null, 'vco3', null, null, null, null]
        },
        wide: {
            cols: 9, rows: 2, fixed: { seq1: 16 },
            slots: ['vco1', 'vco2', 'vco3', 'noise1', 'mix1', 'vcf1', 'vca1', 'dly1', 'out1',
                    'kbd1', 'arp1', 'adsr1', 'adsr2', 'lfo1', 'att1', null, 'seq1', null]
        }
    };
    const SLOTS = { cols: 7, rows: 3, x0: 15, pitchX: 170, y0: 15, pitchY: 290, mode: 'tall' };
    const BASE_W = 1280;        // width of the chassis with 7 columns
    const COL_W = 170;          // width added by each further column
    const ROW_H = 290;          // height of the rack for each row
    const RACK_H_TALL = 3 * ROW_H;

    function slotPosition(i) {
        return {
            x: SLOTS.x0 + (i % SLOTS.cols) * SLOTS.pitchX,
            y: SLOTS.y0 + Math.floor(i / SLOTS.cols) * SLOTS.pitchY
        };
    }

    // Natural size of the whole interface in each layout (the chassis is 1280 px wide with 7 columns;
    // the rack height is 290 px per row; everything else keeps its height)
    function layoutSize(mode) {
        const chassis = document.getElementById('app-container');
        const L = LAYOUTS[mode];
        const curRackH = ROW_H * LAYOUTS[SLOTS.mode].rows;
        return { w: BASE_W + (L.cols - 7) * COL_W, h: chassis.offsetHeight - curRackH + ROW_H * L.rows };
    }

    // Applies the grid of a layout: size of the chassis and of the rack (CSS variables) and the slot geometry
    function setGrid(mode) {
        const L = LAYOUTS[mode];
        SLOTS.mode = mode;
        SLOTS.cols = L.cols;
        SLOTS.rows = L.rows;
        const root = document.documentElement.style;
        root.setProperty('--chassis-w', `${BASE_W + (L.cols - 7) * COL_W}px`);
        root.setProperty('--rack-h', `${ROW_H * L.rows}px`);
        document.body.classList.toggle('layout-wide', mode === 'wide');
        const keys = mode === 'wide' ? 36 : 24;
        if (keys !== keyCount) { keyCount = keys; buildKeys(); }
    }

    // Converts a slot list between layouts: the modules keep their order, the SEQUENCER goes to its fixed place
    function convertSlots(slots, toMode) {
        const L = LAYOUTS[toMode];
        const out = new Array(L.cols * L.rows).fill(null);
        const blocked = new Set();
        Object.keys(L.fixed).forEach(id => {
            const mod = state.modules[id];
            for (let k = 0; k < ((mod && mod.span) || 1); k++) blocked.add(L.fixed[id] + k);
            out[L.fixed[id]] = id;
        });
        let next = 0;
        slots.forEach(id => {
            if (!id || L.fixed[id] !== undefined) return;
            while (blocked.has(next)) next++;
            if (next < out.length) out[next++] = id;
        });
        return out;
    }

    // Switches the whole rack to the other layout
    function setLayout(mode) {
        if (mode === SLOTS.mode) return;
        if (!Object.keys(state.modules).length) { setGrid(mode); fitToScreen(); return; } // before START: the rack is not built yet
        const sameAsDefault = JSON.stringify(state.slots) === JSON.stringify(LAYOUTS[SLOTS.mode].slots);
        const next = sameAsDefault ? LAYOUTS[mode].slots.slice() : convertSlots(state.slots, mode);
        setGrid(mode);
        state.slots = next;
        state.defaultSlots = LAYOUTS[mode].slots.slice();
        state.slots.forEach((id, i) => { if (id) applySlot(id, i); });
        if (state.isStarted) renderCables();
        fitToScreen();
        scheduleAutosave();
    }

    // Which layout suits the window. Touch screens fit both dimensions, so the layout that gives the larger
    // scale wins; with a mouse the page scrolls vertically, so the wide layout is taken only when the window
    // is wide enough to show it at full size and the tall one would not fit in height.
    function chooseLayout() {
        const vw = document.documentElement.clientWidth, vh = window.innerHeight;
        const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        const fit = (m) => {
            const d = layoutSize(m);
            let k = (vw - 8) / d.w;
            k = Math.min(k, (vh - 8) / d.h);
            return coarse ? k : Math.min(1, k);
        };
        const tall = fit('tall'), wide = fit('wide');
        if (coarse) {
            if (wide > tall * 1.05) return 'wide';
            if (tall > wide * 1.05) return 'tall';
            return SLOTS.mode;
        }
        const wideFits = vw >= layoutSize('wide').w + 8;
        if (wideFits && wide > tall * 1.05) return 'wide';
        if (!wideFits) return 'tall';
        return SLOTS.mode;
    }

    // Slot whose centre is nearest to the point (cx, cy)
    // Slots taken by fixed modules (the module itself and the extra slots of a wide one): not a drop target
    function blockedSlots() {
        const blocked = new Set();
        Object.values(state.modules).forEach(m => {
            if (!m.fixed) return;
            const at = state.slots.indexOf(m.id);
            if (at < 0) return;
            for (let k = 0; k < (m.span || 1); k++) blocked.add(at + k);
        });
        return blocked;
    }

    function nearestSlot(cx, cy, panel) {
        let best = 0, bestD = Infinity;
        const blocked = blockedSlots();
        for (let i = 0; i < SLOTS.cols * SLOTS.rows; i++) {
            if (blocked.has(i)) continue;
            const p = slotPosition(i);
            const d = Math.hypot(p.x + panel.offsetWidth / 2 - cx, p.y + panel.offsetHeight / 2 - cy);
            if (d < bestD) { bestD = d; best = i; }
        }
        return best;
    }

    function applySlot(moduleId, slot) {
        const m = state.modules[moduleId];
        const pos = slotPosition(slot);
        m.x = pos.x;
        m.y = pos.y;
        m.element.style.left = `${pos.x}px`;
        m.element.style.top = `${pos.y}px`;
    }

    // Moves a module to the given slot; if occupied, swaps the two modules
    function moveToSlot(moduleId, target) {
        const from = state.slots.indexOf(moduleId);
        const other = state.slots[target];
        if (from === target) { applySlot(moduleId, from); return; }
        state.slots[target] = moduleId;
        state.slots[from] = other;
        applySlot(moduleId, target);
        if (other) applySlot(other, from);
        scheduleAutosave();
    }

    function buildSynthRack() {
        const container = document.getElementById('modules-rack');
        container.innerHTML = '';

        // The first row follows the audio signal path, the following ones collect control and modulation
        // (see LAYOUTS); the starting layout depends on the shape of the window
        setGrid('tall');
        const startMode = chooseLayout();
        setGrid(startMode);
        const layout = LAYOUTS[startMode].slots.slice();
        state.slots = layout.slice();
        state.defaultSlots = layout.slice(); // used to place modules missing from patches saved by older versions
        const at = (id) => slotPosition(layout.indexOf(id));
        const mk = (Cls, id, ...extra) => {
            const p = at(id);
            state.modules[id] = new Cls(id, p.x, p.y, ...extra);
        };
        mk(VCOModule, 'vco1', 'VCO 1');
        mk(VCOModule, 'vco2', 'VCO 2');
        mk(NoiseModule, 'noise1');
        mk(VCFModule, 'vcf1');
        mk(VCAModule, 'vca1');
        mk(DelayModule, 'dly1');
        mk(MasterOutputModule, 'out1');
        mk(KeyboardControllerModule, 'kbd1');
        mk(ADSRModule, 'adsr1', 'ADSR 1');
        mk(ADSRModule, 'adsr2', 'ADSR 2');
        mk(LFOModule, 'lfo1');
        mk(AttenuatorModule, 'att1');
        mk(ArpeggiatorModule, 'arp1');
        mk(MixerModule, 'mix1');
        mk(SequencerModule, 'seq1');
        mk(VCOModule, 'vco3', 'VCO 3', { lo: true }); // created last: the order of creation does not follow the order in the rack

        Object.values(state.modules).forEach(m => {
            m.mergeJackRows();
            container.appendChild(m.element);
        });

        setupInteractionListeners();
        setupDrift();
    }

    // Pitch drift: each VCO gets its own slow random detune (a mean-reverting random walk, a few cents at most,
    // updated every 0.3 s and smoothed), like the unstable oscillators of analog synthesizers. It is added to
    // the detune of the oscillator, so it does not change the saved controls. DRIFT in the top bar turns it off.
    const DRIFT_STEP_MS = 300, DRIFT_MAX_CENTS = 6;
    function gaussian() {
        return (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 1.732; // sd ~1
    }
    function setupDrift() {
        const ctx = state.audioCtx;
        if (state.driftTimer) clearInterval(state.driftTimer);
        const items = ['vco1', 'vco2', 'vco3'].map(id => {
            const m = state.modules[id];
            const src = ctx.createConstantSource();
            src.offset.value = 0;
            m.detuneParams.forEach(p => src.connect(p)); // offset in cents, added to the detune
            src.start();
            return { src, x: 0 };
        });
        state.driftTimer = setInterval(() => {
            const now = ctx.currentTime;
            items.forEach(it => {
                it.x = Math.max(-DRIFT_MAX_CENTS, Math.min(DRIFT_MAX_CENTS, it.x * 0.9 + gaussian() * 0.9));
                if (typeof it.src.offset.setTargetAtTime === 'function') {
                    it.src.offset.setTargetAtTime(state.drift ? it.x : 0, now, 0.5);
                }
            });
        }, DRIFT_STEP_MS);
    }

    function updateDriftButton() {
        const b = document.getElementById('btn-drift');
        if (!b) return;
        b.textContent = state.drift ? 'DRIFT ON' : 'DRIFT OFF';
        b.classList.toggle('is-off', !state.drift);
        b.setAttribute('aria-pressed', String(state.drift));
        b.disabled = !state.isStarted;
    }

    // Output mute: the MUTE button in the top bar, the one in the tutorial panel and the ones
    // inside lesson texts (data-act="mute") all show and toggle the same state.
    function updateMuteButtons() {
        document.querySelectorAll('#btn-mute, [data-act="mute"]').forEach(b => {
            b.textContent = state.muted ? 'UNMUTE' : 'MUTE';
            b.classList.toggle('is-muted', state.muted);
            b.disabled = !state.isStarted;
            b.setAttribute('aria-pressed', String(state.muted));
        });
    }

    function setMuted(muted) {
        state.muted = !!muted;
        const out = state.modules['out1'];
        if (out) out.setMuted(state.muted);
        updateMuteButtons();
        tutorialRefresh(); // the "output is muted" warning depends on this state
    }

    // ==========================================================================
    // 8b. INTEGRATED TUTORIAL
    // ==========================================================================
    // Guided lessons: "patch" steps complete by themselves when the required cables are connected
    // (and the ones to remove are disconnected); "Connect for me" performs the step.
    // Cable specs are [outputModule, outputJack, inputModule, inputJack].

    const C_PITCH_VCO1 = ['kbd1', 'pitchOut', 'vco1', 'cvPitch'];
    const C_VCO_OUT = ['vco1', 'audioOut', 'out1', 'audioIn'];
    const C_VCO_VCF = ['vco1', 'audioOut', 'vcf1', 'audioIn'];
    const C_VCF_OUT = ['vcf1', 'audioOut', 'out1', 'audioIn'];
    const C_VCF_VCA = ['vcf1', 'audioOut', 'vca1', 'audioIn'];
    const C_VCA_OUT = ['vca1', 'audioOut', 'out1', 'audioIn'];
    const C_GATE_ADSR1 = ['kbd1', 'gateOut', 'adsr1', 'gateIn'];
    const C_ENV_VCA = ['adsr1', 'envOut', 'vca1', 'cvIn'];

    // --- Glossary: terms underlined in the lesson texts, explained in a tooltip ---
    // `match` are regular-expression sources; `cs: true` makes the match case-sensitive (acronyms).
    // Only the first occurrence of each term in the text of a step is underlined.
    const GLOSSARY = [
        { id: 'vco', cs: true, match: ['VCO'], title: 'VCO – Voltage-Controlled Oscillator',
          text: 'The sound source. It generates a repeating wave (sine, triangle, sawtooth or square); the frequency of the wave is the pitch of the note, and a control voltage can change it.' },
        { id: 'vcf', cs: true, match: ['VCF'], title: 'VCF – Voltage-Controlled Filter',
          text: 'Removes part of the sound. A low-pass filter lets the low frequencies through and attenuates the highs, making the sound darker. A control voltage can move its cutoff.' },
        { id: 'vca', cs: true, match: ['VCA'], title: 'VCA – Voltage-Controlled Amplifier',
          text: 'Controls the volume. Its gain follows a control voltage, usually an envelope, so that each note fades in and out instead of sounding all the time.' },
        { id: 'lfo', cs: true, match: ['LFO'], title: 'LFO – Low-Frequency Oscillator',
          text: 'An oscillator too slow to be heard as a note (here 0.1 to 20 Hz). It is used as a control voltage to make something move periodically: pitch (vibrato), cutoff (wah) and so on.' },
        { id: 'adsr', cs: true, match: ['ADSR'], title: 'ADSR – Attack, Decay, Sustain, Release',
          text: 'An envelope generator. When a key goes down it outputs a control voltage that rises (attack), falls (decay) to a held level (sustain) and, when the key is released, returns to zero (release). Its curves are exponential, like those of analog circuits (CURVE selects straight ramps instead).' },
        { id: 'cv', cs: true, match: ['CV'], title: 'CV – Control Voltage',
          text: 'A signal that carries no sound: it controls a parameter of another module, such as pitch, cutoff or volume.' },
        { id: 'gate', match: ['gate'], title: 'Gate',
          text: 'A signal that is on while a key is held and off otherwise. It tells envelopes when to start and when to release.' },
        { id: 'envelope', match: ['envelopes?'], title: 'Envelope',
          text: 'A shape that unfolds over time each time a gate arrives. Applied to volume it gives a note its beginning and end; applied to the cutoff it makes the timbre change during the note.' },
        { id: 'attack', cs: true, match: ['ATTACK'], title: 'Attack',
          text: 'Time the envelope takes to rise from zero to its peak after the key is pressed. Long = the sound fades in.' },
        { id: 'decay', cs: true, match: ['DECAY'], title: 'Decay',
          text: 'Time the envelope takes to fall from the peak to the sustain level while the key is still held.' },
        { id: 'sustain', cs: true, match: ['SUSTAIN'], title: 'Sustain',
          text: 'The level the envelope holds as long as the key is down. It is a level, not a time.' },
        { id: 'release', cs: true, match: ['RELEASE'], title: 'Release',
          text: 'Time the envelope takes to fall to zero after the key is released: the tail of the note. With the exponential curve it is the time to cover about 98 % of the fall.' },
        { id: 'oscillator', match: ['oscillators?', 'oscillates?'], title: 'Oscillator',
          text: 'A circuit that produces a repeating wave. Fast ones make audible notes (see VCO); slow ones are used for control (see LFO).' },
        { id: 'waveform', match: ['waveforms?'], title: 'Waveform',
          text: 'The shape of one cycle of a wave. It decides the timbre: sine is pure, triangle is soft, square is hollow, sawtooth is bright and buzzy. A VCO can mix the four at once.' },
        { id: 'drift', match: ['drift'], title: 'Drift',
          text: 'A slow, small and random change of the oscillators\' pitch (a few cents at most), like the instability of analog oscillators. It makes two close oscillators beat slowly. The DRIFT button in the top bar turns it on and off.' },
        { id: 'pwm', match: ['pwm', 'pulse width'], title: 'Pulse width (PWM)',
          text: 'A pulse wave is high for a fraction of each cycle (its width) and low for the rest; 50 % is the square wave. Changing the width changes the timbre, and a slow LFO on it (PWM, pulse width modulation) gives a moving, chorus-like sound.' },
        { id: 'keytrack', match: ['key tracking', 'key track'], title: 'Key tracking',
          text: 'The filter cutoff follows the pitch of the keys, so high notes are filtered less severely than low ones and the timbre stays similar over the keyboard.' },
        { id: 'sync', match: ['hard sync', 'sync'], title: 'Oscillator sync',
          text: 'Hard sync: a master oscillator restarts a slave oscillator at the start of each master cycle. The pitch is the master\'s; the slave\'s frequency shapes the timbre.' },
        { id: 'timbre', match: ['timbre'], title: 'Timbre',
          text: 'The character of a sound that distinguishes two instruments playing the same note. In a synthesizer it depends mainly on the harmonics the sound contains.' },
        { id: 'pitch', match: ['pitch'], title: 'Pitch',
          text: 'How high or low a note sounds. It is set by the frequency of the oscillator.' },
        { id: 'octave', match: ['octaves?'], title: 'Octave',
          text: 'The interval between a note and the same note at double the frequency: 12 semitones.' },
        { id: 'voct', match: ['1 V/octave'], title: '1 V/octave',
          text: 'The usual standard for pitch control voltages: each additional volt raises the pitch by one octave. Here one unit of CV is one octave, so one semitone is 1/12.' },
        { id: 'semitone', match: ['semitones?'], title: 'Semitone',
          text: 'The smallest step on a keyboard: from one key to the next, white or black. 12 semitones make an octave.' },
        { id: 'cents', match: ['cents?'], title: 'Cent',
          text: 'A unit of pitch: 100 cents are a semitone and 1200 cents an octave.' },
        { id: 'detune', match: ['detune'], title: 'Detune',
          text: 'A small deliberate error in tuning. Two oscillators slightly detuned beat against each other, which thickens the sound.' },
        { id: 'ladder', match: ['ladder'], title: 'Ladder filter',
          text: 'A filter made of four identical stages in series with feedback from the last to the first, as in the Moog synthesizers. It attenuates 24 dB per octave and its resonance can make it oscillate on its own.' },
        { id: 'filter', match: ['filters?'], title: 'Filter',
          text: 'A module that attenuates part of the frequency spectrum of a sound.' },
        { id: 'cutoff', match: ['cutoff'], title: 'Cutoff',
          text: 'The frequency where a filter starts to act. In a low-pass filter, frequencies above it are attenuated.' },
        { id: 'resonance', match: ['resonance'], title: 'Resonance',
          text: 'Boosts the frequencies around the cutoff. High values give a whistling, "wow" character.' },
        { id: 'lowpass', cs: true, match: ['LOWPASS', 'low-pass'], title: 'Low-pass',
          text: 'Passes frequencies below the cutoff and attenuates the ones above it. The most common synth filter: lowering the cutoff darkens the sound.' },
        { id: 'highpass', cs: true, match: ['HIGHPASS', 'high-pass'], title: 'High-pass',
          text: 'The opposite of low-pass: attenuates frequencies below the cutoff and keeps the highs. The sound gets thinner.' },
        { id: 'bandpass', cs: true, match: ['BANDPASS', 'band-pass'], title: 'Band-pass',
          text: 'Keeps only a band of frequencies around the cutoff and attenuates both the lows and the highs.' },
        { id: 'modulation', match: ['modulat(?:e|es|ed|ing|ion)'], title: 'Modulation',
          text: 'Using one signal (an LFO, an envelope...) to change a parameter of a module over time.' },
        { id: 'vibrato', match: ['vibrato'], title: 'Vibrato',
          text: 'A small, slow, periodic variation of pitch, like a singer or a violinist adds to a long note.' },
        { id: 'wah', match: ['wah'], title: 'Wah',
          text: 'A periodic sweep of the filter cutoff, like the wah-wah guitar pedal.' },
        { id: 'jack', match: ['jacks?'], title: 'Jack',
          text: 'A socket where a cable plugs in. Outputs send a signal out, inputs receive one.' },
        { id: 'patch', match: ['patch(?:es)?'], title: 'Patch',
          text: 'The set of cables (and knob settings) that defines a sound. "To patch" means to connect modules with cables.' },
        { id: 'attoffset', cs: true, match: ['ATT/OFFSET'], title: 'ATT/OFFSET – Attenuator and offset',
          text: 'Scales a control voltage (makes it weaker, or inverts it with a negative level) and can add a fixed value to it.' },
        { id: 'modwheel', match: ['mod(?:ulation)? wheel'], title: 'Modulation wheel',
          text: 'A wheel or knob that the player moves while playing. Here it produces a CV from 0 to 1 (MOD CV) that can be sent to any CV input, for example to open the filter or to add vibrato.' },
        { id: 'mixer', match: ['mixer'], title: 'Mixer',
          text: 'Combines several audio signals into one, with a separate level for each.' },
        { id: 'delay', match: ['delay'], title: 'Delay',
          text: 'An effect that repeats the sound after a set time, like an echo.' },
        { id: 'feedback', match: ['feedback'], title: 'Feedback',
          text: 'Sends part of the output of the delay back to its input, so the echo repeats and fades away gradually.' },
        { id: 'noise', match: ['noise'], title: 'Noise',
          text: 'A random signal with no pitch. White noise has the same energy at all frequencies and sounds like a hiss; pink noise has more energy in the lows and sounds softer.' },
        { id: 'sequencer', match: ['sequencer', 'sequence'], title: 'Sequencer',
          text: 'Plays a stored pattern of notes automatically, one step after another, at a set tempo. Each step has a pitch and can be turned off to make a rest.' },
        { id: 'rest', match: ['rests?'], title: 'Rest',
          text: 'A step with no note: the gate stays off and the sequencer is silent for that step.' },
        { id: 'arpeggiator', match: ['arpeggiator', 'arpeggio'], title: 'Arpeggiator',
          text: 'Plays the notes of a chord one after another, in a repeating pattern, instead of all at once.' },
        { id: 'notepriority', match: ['note priority'], title: 'Note priority',
          text: 'The rule that chooses which key sounds when several are held on a monophonic keyboard: the last one pressed, the lowest or the highest.' },
        { id: 'legato', match: ['legato'], title: 'Legato',
          text: 'Playing notes joined, with a new key pressed before the previous one is released. Here the pitch changes without a new gate, so the envelope is not restarted.' },
        { id: 'portamento', match: ['portamento'], title: 'Portamento (glide)',
          text: 'The pitch slides from one note to the next instead of jumping. Set with the GLIDE (S) knob of KEYBOARD.' },
        { id: 'glissando', match: ['glissando'], title: 'Glissando',
          text: 'Sliding over the keys so that each one sounds in turn. On the on-screen keyboard: hold the mouse button or a finger down and move.' },
        { id: 'hold', cs: true, match: ['HOLD'], title: 'Hold (arpeggiator)',
          text: 'When on, the notes keep sounding after the keys are released, and new keys are added. Switching it off clears them.' }
    ];
    GLOSSARY.forEach(t => { t.re = new RegExp('\\b(?:' + t.match.join('|') + ')\\b', t.cs ? '' : 'i'); });

    // Wraps the first occurrence of every glossary term inside the lesson text of the panel
    function tutorialMarkTerms(root) {
        const seen = new Set();
        const markNode = (textNode) => {
            let node = textNode;
            for (;;) {
                const text = node.nodeValue;
                let best = null;
                for (const t of GLOSSARY) {
                    if (seen.has(t.id)) continue;
                    const m = t.re.exec(text);
                    if (m && (!best || m.index < best.index || (m.index === best.index && m[0].length > best.len))) {
                        best = { t, index: m.index, len: m[0].length };
                    }
                }
                if (!best) return;
                seen.add(best.t.id);
                const matched = node.splitText(best.index);
                const rest = matched.splitText(best.len);
                const span = document.createElement('span');
                span.className = 't-term';
                span.tabIndex = 0;
                span.dataset.term = best.t.id;
                span.textContent = matched.nodeValue;
                matched.replaceWith(span);
                node = rest;
            }
        };
        root.querySelectorAll('.t-text, .t-lead').forEach(box => {
            const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
                acceptNode: (n) => n.parentElement.closest('button, .t-term') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
            });
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            nodes.forEach(markNode);
        });
    }

    // Tooltip shared by all terms
    function tutorialShowTip(termEl) {
        const def = GLOSSARY.find(t => t.id === termEl.dataset.term);
        if (!def || !TUT.tip) return;
        const tip = TUT.tip;
        tip.innerHTML = `<b>${def.title}</b><span>${def.text}</span>`;
        tip.hidden = false;
        TUT.tipFor = termEl;

        const r = termEl.getBoundingClientRect();
        const tw = tip.offsetWidth, th = tip.offsetHeight;
        let left = r.left + r.width / 2 - tw / 2;
        left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
        let top = r.top - th - 8;
        if (top < 8) top = r.bottom + 8; // not enough room above: show below
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(top)}px`;
    }

    function tutorialHideTip() {
        if (TUT.tip) TUT.tip.hidden = true;
        TUT.tipFor = null;
    }

    const TUTORIAL_LESSONS = [
        {
            title: 'Basic concepts',
            summary: 'Cables, signal types, the typical chain. Read-only.',
            reset: false,
            steps: [
                { title: 'No cable, no sound', text:
                    `<p>Modules are independent: each one produces or processes a signal, but it reaches another module only if a cable connects them. At startup, with the INIT preset, there are no cables and the synth is silent.</p>
                     <p>A cable goes from an <b>output</b> to an <b>input</b>: drag from one jack to the other (if you start from the input, the cable is oriented automatically). <b>Double-click</b> a cable to delete it.</p>` },
                { title: 'Three kinds of signal', text:
                    `<p>The cable colour shows the signal type. Only jacks of the same type can be connected.</p>
                     <ul>
                       <li><b class="t-audio">Red, AUDIO</b>: the sound itself.</li>
                       <li><b class="t-cv">Yellow, CV</b> (control voltage): a value that changes over time and drives a parameter, such as pitch, filter cutoff or volume.</li>
                       <li><b class="t-gate">Green, GATE</b>: on while a key is held, off when it is released.</li>
                     </ul>` },
                { title: 'The typical chain', text:
                    `<p><b>VCO</b> (generates the sound) → <b>VCF</b> (shapes its timbre) → <b>VCA</b> (controls its volume) → <b>OUTPUT</b>.</p>
                     <p>KEYBOARD sends <b>pitch</b> to the VCO and <b>gate</b> to the ADSR. The ADSR produces a CV that rises and falls on every note and, connected to the VCA, opens and closes the sound.</p>
                     <p>The following lessons build this chain one piece at a time.</p>` },
                { title: 'Visual aids', text:
                    `<p>While you drag a cable, compatible jacks are highlighted in gold; a rejected connection makes the jack flash red.</p>
                     <p>In the lessons, the jacks to connect pulse in gold and the modules to adjust are outlined.</p>` }
            ]
        },
        {
            title: 'First sound',
            summary: 'One VCO connected to the output.',
            base: [],
            steps: [
                { title: 'VCO → OUTPUT', focus: ['vco1', 'out1'], need: [C_VCO_OUT], text:
                    `<p>VCO 1 generates a waveform but is not connected to anything. Connect the <b>AUDIO OUT</b> of VCO 1 to the <b>AUDIO IN</b> of OUTPUT (red cable).</p>
                     <p>Note: once connected, the sound is continuous until lesson 4. You can silence it at any time with the <b>MUTE</b> button (top bar and tutorial header).</p>`,
                  done: `<p>The sound is continuous: the VCO always oscillates and nothing interrupts it. This is expected; it is solved in lesson 4.</p>
                         <p>Meanwhile, to silence it: <button class="btn btn-small" data-act="mute">MUTE</button> The patch keeps running; press the button again to hear it.</p>` },
                { title: 'Timbre and level', focus: ['vco1', 'out1'], text:
                    `<p>Change the waveform levels (<b>SINE</b>, <b>TRI</b>, <b>SAW</b>, <b>SQR</b>; try one at 1 and the others at 0) and <b>OCTAVE</b> on VCO 1. <b>VOLUME</b> on OUTPUT sets the level; the <b>SIGNAL</b> LED lights up when a signal is present.</p>` }
            ]
        },
        {
            title: 'Playing with the keyboard',
            summary: 'The pitch CV.',
            base: [C_VCO_OUT],
            steps: [
                { title: 'Pitch CV', focus: ['kbd1', 'vco1'], need: [C_PITCH_VCO1], text:
                    `<p>The VCO plays at a fixed pitch until it receives a pitch CV. Connect the <b>PITCH CV</b> of KEYBOARD to the <b>PITCH CV</b> of VCO 1 (yellow cable).</p>` },
                { title: 'Try some notes', play: true, text:
                    `<p>Press the virtual keys or the computer keys (A W S E D F …). The pitch follows the keyboard.</p>
                     <p>The sound does not stop when you release the key, though: that needs a gate and an envelope (lesson 4). Until then, <b>MUTE</b> silences it between notes.</p>` },
                { title: '1 V/octave scale', focus: ['vco1'], text:
                    `<p>Pitch uses the 1 V/octave scale: one unit of CV is one octave, so each semitone is 1/12. <b>DETUNE</b> shifts the tuning by up to ±50 cents; <b>OCTAVE</b> by whole octaves.</p>` }
            ]
        },
        {
            title: 'The filter',
            summary: 'Putting the VCF in the chain.',
            base: [C_PITCH_VCO1, C_VCO_OUT],
            steps: [
                { title: 'VCO → VCF → OUTPUT', focus: ['vcf1'], need: [C_VCO_VCF, C_VCF_OUT], forbid: [C_VCO_OUT], text:
                    `<p>Insert the filter between the VCO and OUTPUT: <b>VCO → VCF → OUTPUT</b>.</p>
                     <p>The direct VCO → OUTPUT cable must be <b>removed</b> (double-click the cable, shown dashed). If it stays, the unfiltered signal keeps flowing in parallel and the filter is barely audible.</p>
                     <p>The sound is still continuous (fixed in lesson 4): <b>MUTE</b> silences it whenever you want.</p>` },
                { title: 'Cutoff and resonance', focus: ['vcf1'], text:
                    `<p><b>CUTOFF</b>: with TYPE = LOWPASS, frequencies above this value are attenuated; lower it and the sound gets darker. <b>RESONANCE</b> emphasises the region around the cutoff. <b>TYPE</b> also offers HIGHPASS and BANDPASS.</p>` }
            ]
        },
        {
            title: 'Envelope and VCA',
            summary: 'Making the sound start and end with each note.',
            base: [C_PITCH_VCO1, C_VCO_VCF, C_VCF_OUT],
            steps: [
                { title: 'Inserting the VCA', focus: ['vca1'], need: [C_VCF_VCA, C_VCA_OUT], forbid: [C_VCF_OUT], text:
                    `<p>Insert the VCA between the VCF and OUTPUT and remove the direct VCF → OUTPUT cable.</p>`,
                  done: `<p>The sound is now gone: the VCA has <b>INITIAL GAIN</b> at 0 and stays closed until it receives a CV.</p>` },
                { title: 'Gate → ADSR → VCA', focus: ['adsr1', 'vca1'], need: [C_GATE_ADSR1, C_ENV_VCA], text:
                    `<p>The <b class="t-gate">gate</b> signals when a key is held. The ADSR turns it into a <b class="t-cv">CV</b> that rises (ATTACK), falls (DECAY), stays at a level (SUSTAIN) and returns to zero on release (RELEASE).</p>
                     <p>Connect <b>GATE OUT</b> of KEYBOARD to <b>GATE IN</b> of ADSR 1, then <b>ENV OUT</b> of ADSR 1 to <b>CV IN</b> of the VCA.</p>` },
                { title: 'Play', play: true, text:
                    `<p>Press a key: the sound now has a beginning and an end. This is the patch of the BASIC SYNTH preset.</p>` },
                { title: 'Envelope shape', focus: ['adsr1'], text:
                    `<p>Try <b>ATTACK</b> = 1 s (the sound fades in) and <b>RELEASE</b> = 2 s (the tail after release). <b>SUSTAIN</b> is the level held while the key is down; <b>DECAY</b> is the time to reach it from the peak.</p>` }
            ]
        },
        {
            title: 'LFO: vibrato and wah',
            summary: 'Modulating pitch and filter with a slow oscillator.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'Vibrato', focus: ['lfo1', 'vco1'], need: [['lfo1', 'out', 'vco1', 'cvMod']], text:
                    `<p>The LFO is a slow oscillator (<b>RATE</b> in Hz) used as a CV. Connect <b>LFO OUT</b> to <b>MOD CV</b> of VCO 1: the pitch oscillates, which is vibrato.</p>` },
                { title: 'Adjusting it', focus: ['lfo1', 'vco1'], play: true, text:
                    `<p>Play a note. A natural vibrato sits around <b>RATE</b> 5–6 Hz. The depth depends on the LFO <b>AMOUNT</b> and on the VCO <b>MOD DEPTH (CENT)</b>.</p>` },
                { title: 'Wah on the filter', focus: ['vcf1'], need: [['lfo1', 'out', 'vcf1', 'cvCutoff']], text:
                    `<p>One output can feed several inputs. Connect <b>LFO OUT</b> also to <b>CUTOFF CV</b> of the VCF: the cutoff oscillates (wah effect). For a clear effect, lower the VCF <b>CUTOFF</b>.</p>` }
            ]
        },
        {
            title: 'Envelope on the filter',
            summary: 'A second ADSR and ATT/OFFSET on the cutoff.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'Gate to the second ADSR', focus: ['adsr2'], need: [['kbd1', 'gateOut', 'adsr2', 'gateIn']], text:
                    `<p>The same gate can drive several envelopes. Connect <b>GATE OUT</b> of KEYBOARD also to <b>GATE IN</b> of ADSR 2.</p>` },
                { title: 'ADSR 2 → ATT/OFFSET → CUTOFF', focus: ['att1', 'vcf1'],
                  need: [['adsr2', 'envOut', 'att1', 'inA'], ['att1', 'outA', 'vcf1', 'cvCutoff']], text:
                    `<p>Connect <b>ENV OUT</b> of ADSR 2 to <b>IN A</b> of ATT/OFFSET, and <b>OUT A</b> to <b>CUTOFF CV</b> of the VCF.</p>
                     <p>ATT/OFFSET scales a CV: <b>LEVEL A</b> sets its amount (also negative, to invert it), <b>OFFSET A</b> adds a fixed value. The VCF CUTOFF input responds at 2 octaves per unit of CV.</p>` },
                { title: 'Adjust', focus: ['vcf1', 'adsr2'], play: true, text:
                    `<p>Try <b>CUTOFF</b> ≈ 280 and <b>RESONANCE</b> ≈ 6; on ADSR 2: ATTACK 0.01, DECAY 0.35, SUSTAIN 0.15, RELEASE 0.3. On every note the filter opens and then closes again. This is the FILTER ENVELOPE preset.</p>` }
            ]
        },
        {
            title: 'Two oscillators and delay',
            summary: 'Mixing sources, adding an effect.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'VCO 2', focus: ['vco2'], need: [['kbd1', 'pitchOut', 'vco2', 'cvPitch']], text:
                    `<p>Connect the <b>PITCH CV</b> of KEYBOARD to the <b>PITCH CV</b> of VCO 2, so that both oscillators play the same note.</p>
                     <p>With <b>DETUNE</b> on VCO 2 set to a few cents the sound thickens (DUAL VCO preset).</p>` },
                { title: 'MIXER', focus: ['mix1', 'vco1', 'vco2'],
                  need: [['vco1', 'audioOut', 'mix1', 'in1'], ['vco2', 'audioOut', 'mix1', 'in2'], ['mix1', 'out', 'vcf1', 'audioIn']],
                  forbid: [C_VCO_VCF], text:
                    `<p>Two sources must be combined before the filter. Connect <b>AUDIO OUT</b> of VCO 1 to <b>IN 1</b> of the MIXER, <b>AUDIO OUT</b> of VCO 2 to <b>IN 2</b>, and the MIXER <b>AUDIO OUT</b> to <b>AUDIO IN</b> of the VCF. Remove the direct VCO 1 → VCF cable.</p>
                     <p>Each input has its own <b>LEVEL</b>. Lowering the level of one oscillator changes the balance; NOISE can be added on <b>IN 3</b>. The mixer does not normalise the sum: with several inputs at full level the signal is louder.</p>` },
                { title: 'Delay', focus: ['dly1'], need: [['vca1', 'audioOut', 'dly1', 'audioIn'], ['dly1', 'audioOut', 'out1', 'audioIn']], forbid: [C_VCA_OUT], text:
                    `<p>An effect goes into the audio chain: <b>VCA → DELAY → OUTPUT</b>. Connect the two cables and remove the direct VCA → OUTPUT one.</p>
                     <p><b>TIME</b>: spacing between repeats; <b>FEEDBACK</b>: how many repeats; <b>MIX</b>: balance between the direct and the delayed sound.</p>` },
                { title: 'Noise', focus: ['noise1'], text:
                    `<p>NOISE is an audio source without pitch (white or pink): used in place of the VCO it gives percussion and hiss. For a complete example, load the <b>NOISE + DELAY</b> preset from the menu and follow the cables.</p>` }
            ]
        },
        {
            title: 'Waveform mix',
            summary: 'Several waveforms from one oscillator at the same time.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'Four levels', focus: ['vco1'], play: true, text:
                    `<p>Each VCO has four waveforms, each with its own level: <b>SINE</b>, <b>TRI</b>, <b>SAW</b> and <b>SQR</b>. Initially only SAW is at 1.</p>
                     <p>Play a note and move the four knobs: a waveform at 0 is silent, so the old "choose one waveform" is the case where one level is 1 and the others 0.</p>` },
                { title: 'Mixing them', focus: ['vco1'], play: true, text:
                    `<p>Try <b>SAW</b> = 0.7 and <b>SQR</b> = 0.5: the two waves start together on every cycle, so the result is one oscillator with a fuller, more complex timbre than either wave alone. Adding <b>SINE</b> at a low level strengthens the fundamental.</p>
                     <p>This is different from two VCOs through the MIXER: there the two waves can have different pitches or detune; here they always share the same pitch and phase.</p>` },
                { title: 'Level of the sum', focus: ['vco1'], text:
                    `<p>If the levels add up to more than 1, the oscillator divides them by their sum, so that raising a third waveform does not make the output louder and it never exceeds the single-wave level. If the sum is 1 or less, the levels are used as they are.</p>
                     <p>For an example with two oscillators, load the <b>MULTI WAVE</b> preset from the menu.</p>` }
            ]
        },
        {
            title: 'Oscillator sync',
            summary: 'One VCO restarts another: the classic sweeping lead.',
            needsWorklet: true,
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT, C_VCO_VCF],
            steps: [
                { title: 'What sync is', focus: ['vco1', 'vco2'], text:
                    `<p>With <b>hard sync</b> a <i>master</i> oscillator restarts a <i>slave</i> oscillator at the beginning of each of its own cycles. The pitch you hear is the master's; the slave's frequency only decides which part of its wave is played before it is cut and restarted, and that decides the timbre.</p>
                     <p>The master's <b>SYNC OUT</b> goes to the slave's <b>SYNC IN</b>. Only the slave is normally heard.</p>` },
                { title: 'Master and slave', focus: ['vco1', 'vco2', 'vcf1'],
                  need: [['kbd1', 'pitchOut', 'vco2', 'cvPitch'], ['vco1', 'syncOut', 'vco2', 'syncIn'], ['vco2', 'audioOut', 'vcf1', 'audioIn']],
                  forbid: [C_VCO_VCF], play: true, text:
                    `<p>Connect the <b>PITCH CV</b> of KEYBOARD to the <b>PITCH CV</b> of VCO 2, <b>SYNC OUT</b> of VCO 1 to <b>SYNC IN</b> of VCO 2, and <b>AUDIO OUT</b> of VCO 2 to <b>AUDIO IN</b> of the VCF. Remove the direct VCO 1 → VCF cable: VCO 1 is only the master.</p>
                     <p>Play a note, then raise <b>OCTAVE</b> on VCO 2 to +1 or change its <b>DETUNE</b>: the pitch stays the same, the timbre changes. With VCO 2 at the same frequency as VCO 1 there is no audible effect.</p>` },
                { title: 'The sweep', focus: ['lfo1', 'vco2'], need: [['lfo1', 'out', 'vco2', 'cvPitch']], play: true, text:
                    `<p>Connect <b>LFO OUT</b> to the <b>PITCH CV</b> of VCO 2. Set the LFO <b>RATE</b> to about 0.3 Hz and <b>AMOUNT</b> to about 0.6, with VCO 2 at OCTAVE +1.</p>
                     <p>The slave's frequency now rises and falls slowly while the heard pitch stays the master's: this is the sweep typical of sync leads. Load the <b>SYNC LEAD</b> preset to hear the complete patch.</p>
                     <p>Note: a sync cable that would close a loop (VCO 1 → VCO 2 → VCO 1) is refused.</p>` }
            ]
        },
        {
            title: 'Pulse width and key tracking',
            summary: 'A pulse wave that moves, and a filter that follows the keys.',
            needsWorklet: true,
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'The pulse wave', focus: ['vco1'], play: true, text:
                    `<p>The <b>SQR</b> level of a VCO is a <i>pulse</i> wave: it stays high for a fraction of each cycle (its <b>width</b>) and low for the rest. Set <b>SAW</b> to 0 and <b>SQR</b> to 1, then play a note.</p>
                     <p>With <b>PULSE W</b> at 0.5 the wave is a square: hollow, with odd harmonics only. Move PULSE W towards 0.1 or 0.9: the sound becomes thinner and more nasal, and also quieter, because a narrow pulse carries less energy.</p>` },
                { title: 'Moving the width (PWM)', focus: ['lfo1', 'vco1'], need: [['lfo1', 'out', 'vco1', 'cvPwm']], play: true, text:
                    `<p>Connect <b>LFO OUT</b> to <b>PWM CV</b> of VCO 1. Set the LFO <b>RATE</b> to about 0.6 Hz and <b>AMOUNT</b> to 0.7, with PULSE W at 0.5.</p>
                     <p>The width now swings around its centre and the timbre changes continuously, which sounds like two slightly detuned oscillators. This is <b>PWM</b>. A deeper AMOUNT reaches narrower pulses; with AMOUNT 1 the width goes through its whole range.</p>` },
                { title: 'The problem with high notes', focus: ['vcf1'], play: true, text:
                    `<p>Lower the <b>CUTOFF</b> of the VCF to about 500 Hz and play a low note and then a high one (use OCTAVE on the keyboard bar). The high note is much duller: the cutoff stays fixed while the harmonics move up with the pitch, so more of them fall above the cutoff.</p>` },
                { title: 'Key tracking', focus: ['kbd1', 'vcf1'], need: [['kbd1', 'pitchOut', 'vcf1', 'keyCv']], play: true, text:
                    `<p>Connect <b>PITCH CV</b> of KEYBOARD to <b>KEY CV</b> of the VCF. The cutoff now follows the pitch: with <b>KEY TRACK</b> at 1 it rises one octave for each octave you play, so the timbre is the same over the whole keyboard.</p>
                     <p>Try KEY TRACK at 0.5 (the cutoff follows half as fast) and at 0 (no effect: it is the same as having no cable). Raise <b>RESONANCE</b> to hear the filter's peak move with the notes. The <b>PWM LEAD</b> preset combines both techniques.</p>` }
            ]
        },
        {
            title: 'Arpeggiator',
            summary: 'Playing a chord one note at a time, automatically.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'What it does', focus: ['arp1'], text:
                    `<p>An arpeggiator takes the keys you hold and plays them one after another, over and over, in a pattern. It has its own <b>PITCH CV</b> and <b>GATE OUT</b>; the held keys reach it directly, with no cable.</p>
                     <p>Since it takes the place of the keyboard as the source of pitch and gate, the KEYBOARD cables must be replaced by the ARPEGGIATOR ones.</p>` },
                { title: 'ARPEGGIATOR → VCO and ADSR', focus: ['arp1'],
                  need: [['arp1', 'pitchOut', 'vco1', 'cvPitch'], ['arp1', 'gateOut', 'adsr1', 'gateIn']],
                  forbid: [C_PITCH_VCO1, C_GATE_ADSR1], text:
                    `<p>Connect <b>PITCH CV</b> of ARPEGGIATOR to <b>PITCH CV</b> of VCO 1 and its <b>GATE OUT</b> to <b>GATE IN</b> of ADSR 1. Remove the two KEYBOARD cables to the same inputs (dashed): two cables on one input would be summed.</p>` },
                { title: 'Play a chord', focus: ['arp1'], play: true, text:
                    `<p>Hold several keys together (for example A, D and G on the computer keyboard, or a chord on a MIDI keyboard): the notes are repeated one by one.</p>
                     <p>With the mouse you can only press one key at a time: set <b>HOLD</b> to ON and click the keys one after another, so they keep sounding. Set HOLD to OFF to clear them.</p>` },
                { title: 'Pattern and speed', focus: ['arp1'], text:
                    `<ul>
                       <li><b>PATTERN</b>: UP, DOWN, UP/DOWN, or PLAYED (the order in which you pressed the keys).</li>
                       <li><b>RATE</b> and <b>TEMPO (BPM)</b>: the note value of each step (1/4, 1/8 or 1/16) and the speed in beats per minute.</li>
                       <li><b>OCTAVES</b>: repeats the pattern 1 to 3 octaves higher.</li>
                       <li><b>GATE LEN</b>: how long each note is held inside its step; short values sound staccato.</li>
                     </ul>
                     <p>The ARPEGGIO preset is a complete example.</p>` }
            ]
        },
        {
            title: 'Sequencer',
            summary: 'A 16-step pattern played automatically.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'What it does', focus: ['seq1'], text:
                    `<p>A sequencer plays a pattern of up to 16 steps by itself, one step after the other. Each step has a <b>pitch</b> (the bar: drag it up or down, the line marks C4) and a <b>gate</b> (the red lamp under the bar: when it is off the step is a <b>rest</b>).</p>
                     <p>Like the ARPEGGIATOR it has its own <b>PITCH CV</b> and <b>GATE OUT</b>, so it replaces the KEYBOARD cables.</p>` },
                { title: 'SEQUENCER → VCO and ADSR', focus: ['seq1'],
                  need: [['seq1', 'pitchOut', 'vco1', 'cvPitch'], ['seq1', 'gateOut', 'adsr1', 'gateIn']],
                  forbid: [C_PITCH_VCO1, C_GATE_ADSR1], text:
                    `<p>Connect <b>PITCH CV</b> of the SEQUENCER to <b>PITCH CV</b> of VCO 1 and its <b>GATE OUT</b> to <b>GATE IN</b> of ADSR 1. Remove the two KEYBOARD cables to the same inputs (dashed).</p>` },
                { title: 'Run it', focus: ['seq1'], play: true, text:
                    `<p>Press <b>RUN</b> on the SEQUENCER: the white frame shows the step being played. Drag the bars to change the notes while it plays and click the lamps to turn steps on and off. <b>STOP</b> halts it.</p>` },
                { title: 'Controls', focus: ['seq1'], text:
                    `<ul>
                       <li><b>TEMPO (BPM)</b> and <b>RATE</b>: speed, and the note value of each step (1/4, 1/8, 1/16).</li>
                       <li><b>STEPS</b>: how many steps are played (1 to 16); the others are dimmed.</li>
                       <li><b>GATE LEN</b>: how long each note is held inside its step.</li>
                       <li><b>KEY TRANSPOSE</b>: with ON, the key that sounds on the keyboard (by default the last one you press) transposes the whole pattern (C4 = no change).</li>
                     </ul>
                     <p>The SEQUENCE preset is a complete example: load it and press RUN.</p>` }
            ]
        },
        {
            title: 'Modulation wheel',
            summary: 'A hand-controlled CV: filter and vibrato.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'MOD CV', focus: ['kbd1'], text:
                    `<p>The <b>MOD WHEEL</b> knob of KEYBOARD, the <b>MOD</b> wheel at the left of the keys (they are the same control) or the modulation wheel of a MIDI keyboard (CC 1) set a CV from 0 to 1, available on the <b>MOD CV</b> jack. It is a CV you control by hand while playing.</p>` },
                { title: 'Wheel on the filter', focus: ['kbd1', 'vcf1'], need: [['kbd1', 'modOut', 'vcf1', 'cvCutoff']], text:
                    `<p>Connect <b>MOD CV</b> of KEYBOARD to <b>CUTOFF CV</b> of the VCF. Set the VCF <b>CUTOFF</b> low (for example 300) and move the wheel while holding a key: at 1 the cutoff is raised by two octaves.</p>` },
                { title: 'Wheel on vibrato', focus: ['kbd1', 'lfo1', 'vco1'],
                  need: [['lfo1', 'out', 'vco1', 'cvMod'], ['kbd1', 'modOut', 'lfo1', 'cvAmount']], text:
                    `<p>Connect <b>LFO OUT</b> to <b>MOD CV</b> of VCO 1 and <b>MOD CV</b> of KEYBOARD to <b>AMOUNT CV</b> of the LFO. Set the LFO <b>AMOUNT</b> knob to 0 and <b>RATE</b> to about 5.</p>
                     <p>The wheel is now added to the LFO amount: with the wheel at 0 there is no vibrato, and it grows as you raise it. This is the usual way a synth gives vibrato under the player's control.</p>` }
            ]
        },
        {
            title: 'Envelope curves',
            summary: 'Exponential or linear: how the CURVE switch changes the envelope.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'Two shapes', focus: ['adsr1'], play: true, text:
                    `<p>Each ADSR has a <b>CURVE</b> switch: <b>EXP</b> (exponential, the default) and <b>LIN</b> (linear). Set <b>ATTACK</b> to about 1 s and <b>RELEASE</b> to about 2 s, then play and release a note with each setting.</p>
                     <p>With <b>LIN</b> the level changes at a constant rate: it rises in a straight line and falls in a straight line. With <b>EXP</b> it changes quickly at first and slowly towards the end of each stage, like the charge and discharge of a capacitor in an analog envelope generator: the attack is fast at the start and slows near the peak, and the release drops fast and then leaves a long, quiet tail.</p>` },
                { title: 'What the times mean', focus: ['adsr1'], text:
                    `<p>In <b>LIN</b> the times are the duration of each ramp. In <b>EXP</b> the <b>ATTACK</b> is still the exact time to reach the peak, but <b>DECAY</b> and <b>RELEASE</b> are the time needed to cover about 98 % of the distance towards the target; the last part of the curve takes longer, which is why an exponential release seems to linger.</p>
                     <p>With very short times (a few milliseconds) the two curves are practically indistinguishable; the difference is clearest with times above a few tenths of a second.</p>` },
                { title: 'On the filter too', focus: ['adsr2', 'vcf1'],
                  need: [['kbd1', 'gateOut', 'adsr2', 'gateIn'], ['adsr2', 'envOut', 'att1', 'inA'], ['att1', 'outA', 'vcf1', 'cvCutoff']], play: true, text:
                    `<p>Connect <b>GATE OUT</b> of KEYBOARD to <b>GATE IN</b> of ADSR 2, <b>ENV OUT</b> of ADSR 2 to <b>IN A</b> of ATT/OFFSET and <b>OUT A</b> to <b>CUTOFF CV</b> of the VCF (the same as in the lesson on the filter envelope). Set the VCF <b>CUTOFF</b> to about 280, <b>RESONANCE</b> to about 6, and on ADSR 2 <b>ATTACK</b> 0.01, <b>DECAY</b> 0.8, <b>SUSTAIN</b> 0.1.</p>
                     <p>Each ADSR has its own CURVE: switch ADSR 2 between EXP and LIN and listen to how the filter closes after the attack. It is independent of the curve of ADSR 1 on the volume.</p>` }
            ]
        },
        {
            title: 'Note priority and glissando',
            summary: 'Which key sounds when several are held, legato, glide and sliding over the keys.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'One note at a time', focus: ['kbd1'], play: true, text:
                    `<p>The synth is monophonic: only one pitch sounds at a time. When you hold several keys, <b>NOTE PRIORITY</b> on KEYBOARD decides which one is heard: <b>LAST</b> (the most recent key, the default), <b>LOW</b> (the lowest key) or <b>HIGH</b> (the highest).</p>
                     <p>The original Minimoog Model D has a low-note priority keyboard with a single trigger; the 2016 reissue lets you choose the priority.</p>` },
                { title: 'Try the three priorities', focus: ['kbd1'], play: true, text:
                    `<p>With the computer keyboard, hold <b>A</b> (C) and, while holding it, press <b>D</b> (E). With <b>LAST</b> you hear E, with <b>LOW</b> you keep hearing C, with <b>HIGH</b> you hear E. Change NOTE PRIORITY and repeat.</p>
                     <p>Now release the key that is sounding while the other is still held. The pitch passes to the other key <i>without a new attack</i> of the envelope: this is called <b>legato</b>. Releasing a key that was not sounding changes nothing.</p>` },
                { title: 'Legato and glide', focus: ['kbd1'], play: true, text:
                    `<p>The <b>GLIDE (S)</b> knob of KEYBOARD adds <b>portamento</b>: the pitch slides from one note to the next in the time you set (a constant time, whatever the interval). Set it to about 0.2 s, hold a key and add another: the pitch glides.</p>
                     <p>Legato passages (the previous step) are the most natural use of glide, because the envelope is not restarted between the notes.</p>` },
                { title: 'Glissando on the keys', focus: ['kbd1'], play: true, text:
                    `<p>On the on-screen keyboard you can hold the mouse button (or a finger) down and <b>slide</b> over the keys: each key you cross sounds in turn. The new key is pressed before the old one is released, as a finger does on a physical keyboard, so the result depends on the priority:</p>
                     <ul>
                       <li><b>LAST</b>: every key crossed sounds with a new attack, going up and going down.</li>
                       <li><b>LOW</b>: going down every key has a new attack; going up only the first one is attacked and the pitch then passes from key to key in legato.</li>
                       <li><b>HIGH</b>: the opposite of LOW.</li>
                     </ul>
                     <p>Try the three priorities, with and without GLIDE. Sliding works only on the on-screen keyboard, not with the computer keys.</p>` }
            ]
        },
        {
            title: 'VCO 3 as an LFO',
            summary: 'The LOW range of VCO 3 and its CV OUT jack.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'The LOW range', focus: ['vco3'], text:
                    `<p>VCO 3 is the only oscillator with a <b>RANGE</b> switch. In <b>AUDIO</b> it is a normal VCO. In <b>LOW</b> its frequency is six octaves lower: about 4 Hz with OCTAVE 0, and from about 1 Hz (OCTAVE −2) to about 16 Hz (OCTAVE +2). That is the range of an LFO.</p>
                     <p>In LOW the <b>DETUNE</b> knob acts twelve times stronger (up to ±600 cents), so it works as a fine adjustment of the rate. The four waveform levels (SINE, TRI, SAW, SQR) and PULSE W are the same as in audio.</p>` },
                { title: 'CV OUT → MOD CV', focus: ['vco3', 'vco1'], need: [['vco3', 'cvOut', 'vco1', 'cvMod']], play: true, text:
                    `<p>Set VCO 3 to <b>LOW</b>, with <b>SINE</b> at 1 and the other levels at 0. Connect <b>CV OUT</b> of VCO 3 to <b>MOD CV</b> of VCO 1, set <b>MOD DEPTH (CENT)</b> of VCO 1 to about 40 and play a note: it is a vibrato, like the one made with the LFO module.</p>
                     <p><b>CV OUT</b> carries the same signal as AUDIO OUT, on a jack that can be cabled to CV inputs. Its amplitude is about ±0.8 and there is no AMOUNT knob: the depth is set on the destination (MOD DEPTH) or with ATT/OFFSET.</p>` },
                { title: 'Rate and shape', focus: ['vco3'], play: true, text:
                    `<p>Change <b>OCTAVE</b> and <b>DETUNE</b> of VCO 3 to change the speed of the vibrato, and mix <b>TRI</b>, <b>SAW</b> or <b>SQR</b> to change its shape (a sawtooth gives a ramp, a square an alternation between two pitches).</p>
                     <p>Unlike the LFO module, VCO 3 does not show its rate in Hz, but it has several waveforms at once, and its CV OUT can go to any CV input (CUTOFF CV through ATT/OFFSET, PWM CV...). The <b>OSC 3 AS LFO</b> preset loads this patch.</p>` }
            ]
        },
        {
            title: 'Module guide',
            summary: 'Quick reference. Read-only.',
            reset: false,
            steps: [
                { title: 'Sources', text:
                    `<ul>
                       <li><b>VCO 1, VCO 2, VCO 3</b>: oscillators with four waveforms at once (SINE, TRI, SAW, SQR levels). Inputs: PITCH CV, MOD CV (vibrato), SYNC IN. Outputs: AUDIO OUT, SYNC OUT. VCO 3 also has a LOW range (about 1 to 16 Hz) and a CV OUT, to use it as an LFO. PULSE W sets the width of the SQR wave and PWM CV modulates it. Both have a slight random pitch drift unless DRIFT is off in the top bar.</li>
                       <li><b>NOISE</b>: white or pink noise.</li>
                       <li><b>KEYBOARD</b>: sends PITCH CV and GATE according to the keys, plus MOD CV from the MOD WHEEL. NOTE PRIORITY chooses which key sounds when several are held (last, lowest or highest).</li>
                     </ul>` },
                { title: 'Control', text:
                    `<ul>
                       <li><b>ADSR 1, ADSR 2</b>: turn a gate into an envelope CV.</li>
                       <li><b>LFO</b>: slow periodic CV; AMOUNT CV adds a CV to its amount.</li>
                       <li><b>ARPEGGIATOR</b>: plays the held keys one after another; has its own PITCH CV and GATE OUT.</li>
                       <li><b>SEQUENCER</b>: 16 steps, each with a pitch and a gate; RUN starts it; own PITCH CV and GATE OUT.</li>
                       <li><b>ATT/OFFSET</b>: two channels that scale, invert or shift a CV.</li>
                     </ul>` },
                { title: 'Processing and output', text:
                    `<ul>
                       <li><b>VCF</b>: filter (LOWPASS, HIGHPASS, BANDPASS), with CUTOFF CV and KEY CV (the cutoff follows a pitch CV by the amount of KEY TRACK).</li>
                       <li><b>VCA</b>: volume = INITIAL GAIN + CV × CV AMOUNT, limited between 0 and 1.</li>
                       <li><b>MIXER</b>: four audio inputs with their own LEVEL, summed into one output.</li>
                       <li><b>DELAY</b>: echo with TIME, FEEDBACK and MIX.</li>
                       <li><b>OUTPUT</b>: master VOLUME and SIGNAL LED.</li>
                     </ul>
                     <p>Module positions can be swapped by dragging them by the title bar.</p>` }
            ]
        },
        {
            title: 'No sound?',
            summary: 'Things to check, in order. Read-only.',
            reset: false,
            steps: [
                { title: 'The path', text:
                    `<ol>
                       <li>From the VCO (or NOISE) there must be an unbroken chain of <b class="t-audio">red</b> cables up to the <b>AUDIO IN of OUTPUT</b>.</li>
                       <li>If the <b>SIGNAL</b> LED on OUTPUT is lit, the signal is arriving; if it is off, the problem is upstream.</li>
                       <li>Check OUTPUT <b>VOLUME</b>, that the synth has been started (START SYNTH) and that the <b>MUTE</b> button is not active (it then reads UNMUTE).</li>
                     </ol>` },
                { title: 'VCA and envelope', text:
                    `<ol start="4">
                       <li>If there is a VCA, it must receive a CV (ADSR ENV OUT → CV IN) or have <b>INITIAL GAIN</b> &gt; 0. With both at zero it stays silent.</li>
                       <li>The ADSR only fires if it receives the <b class="t-gate">gate</b>: KEYBOARD GATE OUT → ADSR GATE IN.</li>
                       <li>With SUSTAIN at 0 the sound dies right after the decay.</li>
                       <li>With the ARPEGGIATOR in the chain, notes only sound while keys are held (or with HOLD on). With the SEQUENCER, press RUN.</li>
                     </ol>` },
                { title: 'Filter and pitch', text:
                    `<ol start="7">
                       <li>A very low <b>CUTOFF</b> (LOWPASS) or a very high one (HIGHPASS) lets little or nothing through.</li>
                       <li>If notes do not change pitch, the PITCH CV cable from KEYBOARD to the VCO is missing.</li>
                       <li>If two cables reach the same input they are summed: a forgotten direct cable can mask a filter or a VCA.</li>
                       <li>When in doubt: load the <b>BASIC SYNTH</b> preset from the menu, then change one thing at a time.</li>
                     </ol>` }
            ]
        }
    ];

    function tutorialHasPatch(c) {
        return state.patches.some(p => p.srcModuleId === c[0] && p.srcJackId === c[1] &&
                                       p.destModuleId === c[2] && p.destJackId === c[3]);
    }

    function tutorialJackName(moduleId, jackId) {
        const m = state.modules[moduleId];
        const j = m && m.jacks[jackId];
        return j ? `${m.title} · ${j.label}` : `${moduleId}.${jackId}`;
    }

    function tutorialCableName(c) {
        return `${tutorialJackName(c[0], c[1])} → ${tutorialJackName(c[2], c[3])}`;
    }

    function tutorialStep() {
        return TUT.lesson === null ? null : TUTORIAL_LESSONS[TUT.lesson].steps[TUT.step];
    }

    function tutorialStepDone(step) {
        if (step.play) return TUT.noteSeen;
        if (!step.need && !step.forbid) return true;
        return (step.need || []).every(tutorialHasPatch) && (step.forbid || []).every(c => !tutorialHasPatch(c));
    }

    function tutorialClearHints() {
        document.querySelectorAll('.jack-hint').forEach(el => el.classList.remove('jack-hint'));
        document.querySelectorAll('.module-hint').forEach(el => el.classList.remove('module-hint'));
        TUT.hintPatches = new Set();
    }

    function tutorialApplyHints() {
        tutorialClearHints();
        const step = tutorialStep();
        if (!TUT.open || !step || !state.isStarted) { if (state.isStarted) renderCables(); return; }
        (step.focus || []).forEach(id => {
            const m = state.modules[id];
            if (m && m.element) m.element.classList.add('module-hint');
        });
        (step.need || []).filter(c => !tutorialHasPatch(c)).forEach(c => {
            [[c[0], c[1]], [c[2], c[3]]].forEach(([mid, jid]) => {
                const j = state.modules[mid] && state.modules[mid].jacks[jid];
                if (j && j.element) j.element.classList.add('jack-hint');
            });
        });
        (step.forbid || []).forEach(c => {
            state.patches.forEach(p => {
                if (p.srcModuleId === c[0] && p.srcJackId === c[1] && p.destModuleId === c[2] && p.destJackId === c[3]) {
                    TUT.hintPatches.add(p.id);
                }
            });
        });
        renderCables();
    }

    function tutorialRefresh() {
        if (!TUT.open || TUT.busy || TUT.raf) return;
        TUT.raf = requestAnimationFrame(() => {
            TUT.raf = 0;
            tutorialRender();
        });
    }

    function tutorialRender() {
        if (!TUT.body) return;
        let html;
        if (TUT.lesson === null) html = tutorialMenuHtml();
        else if (TUT.intro) html = tutorialIntroHtml();
        else html = tutorialStepHtml();
        tutorialHideTip();
        TUT.body.innerHTML = html;
        tutorialMarkTerms(TUT.body);
        updateMuteButtons();
        tutorialApplyHints();
    }

    function tutorialMenuHtml() {
        const items = TUTORIAL_LESSONS.map((l, i) => {
            const noWorklet = !!l.needsWorklet && state.isStarted && !state.ladderReady;
            const locked = (l.reset !== false && !state.isStarted) || noWorklet;
            return `<button class="t-lesson${TUT.completed.has(i) ? ' t-completed' : ''}" data-act="lesson" data-i="${i}"${locked ? ' disabled' : ''}>
                        <span class="t-num">${TUT.completed.has(i) ? '✓' : i}</span>
                        <span><b>${l.title}</b><br><small>${l.summary}${noWorklet ? ' Not available: it needs the page to be served over http(s), not opened as a file.' : ''}</small></span>
                    </button>`;
        }).join('');
        const warn = state.isStarted ? '' : '<p class="t-warn">Press START SYNTH to use the lessons that involve cables.</p>';
        return `<p class="t-lead">This synth is modular: it makes no sound until the modules are connected with cables. The lessons build a patch one piece at a time. Steps that involve cables complete by themselves when the connection is correct.</p>${warn}<div class="t-lessons">${items}</div>`;
    }

    function tutorialIntroHtml() {
        const l = TUTORIAL_LESSONS[TUT.lesson];
        const warn = l.reset === false ? '' :
            '<p class="t-warn">Starting the lesson replaces the current patch and resets all knobs to their initial values.</p>';
        return `<div class="t-crumb"><a data-act="menu">← Lessons</a></div>
                <h3>${l.title}</h3><p>${l.summary}</p>${warn}
                <div class="t-nav"><button class="btn btn-primary btn-small" data-act="begin">${l.reset === false ? 'Read' : 'Start'}</button></div>`;
    }

    function tutorialStepHtml() {
        const l = TUTORIAL_LESSONS[TUT.lesson];
        const step = l.steps[TUT.step];
        const done = tutorialStepDone(step);
        const last = TUT.step === l.steps.length - 1;
        let reqs = '';
        if (step.need) reqs += step.need.map(c => `<li class="${tutorialHasPatch(c) ? 'ok' : 'todo'}">${tutorialHasPatch(c) ? '✓' : '○'} ${tutorialCableName(c)}</li>`).join('');
        if (step.forbid) reqs += step.forbid.map(c => `<li class="${tutorialHasPatch(c) ? 'todo' : 'ok'}">${tutorialHasPatch(c) ? '○ remove:' : '✓ removed:'} ${tutorialCableName(c)}</li>`).join('');
        if (step.play) reqs += `<li class="${TUT.noteSeen ? 'ok' : 'todo'}">${TUT.noteSeen ? '✓' : '○'} play a note</li>`;
        const mutedNote = step.play && state.muted ?
            '<p class="t-warn">The output is muted: press <button class="btn btn-small" data-act="mute">UNMUTE</button> to hear the notes.</p>' : '';
        const status = done && (step.need || step.forbid || step.play) ? `<div class="t-done">✓ Step completed</div>${step.done ? `<div class="t-text">${step.done}</div>` : ''}` : '';
        const canSolve = (step.need || step.forbid) && !done;
        return `<div class="t-crumb"><a data-act="menu">← Lessons</a><span>${TUT.lesson}. ${l.title} · ${TUT.step + 1}/${l.steps.length}</span></div>
                <h3>${step.title}</h3>
                <div class="t-text">${step.text}</div>
                ${reqs ? `<ul class="t-reqs">${reqs}</ul>` : ''}
                ${mutedNote}
                ${status}
                <div class="t-nav">
                    <button class="btn btn-small" data-act="prev"${TUT.step === 0 ? ' disabled' : ''}>Back</button>
                    ${canSolve ? '<button class="btn btn-small" data-act="solve">Connect for me</button>' : ''}
                    <button class="btn btn-small${done ? ' btn-primary' : ''}" data-act="next">${last ? 'Finish' : 'Next'}</button>
                </div>`;
    }

    function tutorialSolve() {
        const step = tutorialStep();
        if (!step) return;
        TUT.busy = true;
        (step.forbid || []).forEach(c => {
            state.patches.filter(p => p.srcModuleId === c[0] && p.srcJackId === c[1] &&
                                      p.destModuleId === c[2] && p.destJackId === c[3])
                         .forEach(p => disconnectPatch(p.id));
        });
        (step.need || []).forEach(c => connectPatch(c[0], c[1], c[2], c[3]));
        TUT.busy = false;
        tutorialRender();
    }

    function tutorialBegin() {
        const l = TUTORIAL_LESSONS[TUT.lesson];
        if (l.reset !== false) {
            TUT.busy = true;
            clearAllPatches();
            resetAllControls();
            (l.base || []).forEach(c => connectPatch(c[0], c[1], c[2], c[3]));
            TUT.busy = false;
        }
        TUT.intro = false;
        TUT.step = 0;
        TUT.noteSeen = false;
        tutorialRender();
    }

    function tutorialGoto(step) {
        TUT.step = step;
        TUT.noteSeen = false;
        tutorialRender();
    }

    function tutorialOnClick(e) {
        const btn = e.target.closest('[data-act]');
        if (!btn || btn.disabled) return;
        const act = btn.dataset.act;
        const l = TUT.lesson === null ? null : TUTORIAL_LESSONS[TUT.lesson];
        if (act === 'close') return tutorialToggle(false);
        if (act === 'mute') { setMuted(!state.muted); btn.blur(); return; }
        if (act === 'min') {
            TUT.el.classList.toggle('minimized');
            return;
        }
        if (act === 'menu') { TUT.lesson = null; TUT.intro = false; }
        else if (act === 'lesson') { TUT.lesson = parseInt(btn.dataset.i, 10); TUT.intro = true; }
        else if (act === 'begin') return tutorialBegin();
        else if (act === 'prev') return tutorialGoto(Math.max(0, TUT.step - 1));
        else if (act === 'next') {
            if (TUT.step >= l.steps.length - 1) { TUT.completed.add(TUT.lesson); TUT.lesson = null; }
            else return tutorialGoto(TUT.step + 1);
        }
        else if (act === 'solve') return tutorialSolve();
        tutorialRender();
        btn.blur();
    }

    function tutorialPlace() {
        const chassis = document.getElementById('app-container').getBoundingClientRect();
        const el = TUT.el;
        const w = el.offsetWidth || 340;
        if (window.innerWidth - chassis.right >= w + 16) {
            // room beside the chassis: dock to its side
            el.style.left = `${Math.round(chassis.right + 12)}px`;
            el.style.top = `${Math.max(10, Math.round(chassis.top))}px`;
        } else {
            // overlay at the bottom right, anchored to the bottom edge: it grows upwards
            // and keeps the module area as free as possible
            el.style.left = `${Math.max(10, window.innerWidth - w - 14)}px`;
            el.style.top = 'auto';
            el.style.bottom = '14px';
        }
    }

    function tutorialToggle(open) {
        TUT.open = open === undefined ? !TUT.open : open;
        TUT.el.hidden = !TUT.open;
        TUT.btn.classList.toggle('active', TUT.open);
        if (TUT.open) {
            TUT.el.classList.remove('minimized');
            tutorialRender();
            if (!TUT.placed) { tutorialPlace(); TUT.placed = true; }
        } else {
            tutorialClearHints();
            if (state.isStarted) renderCables();
        }
    }

    function setupTutorial() {
        const panel = document.createElement('aside');
        panel.id = 'tutorial-panel';
        panel.className = 'tutorial-panel';
        panel.hidden = true;
        panel.innerHTML = `<div class="tutorial-header"><span class="tutorial-title">TUTORIAL</span>
            <button class="t-mute" data-act="mute" title="Silence or restore the output" disabled>MUTE</button>
            <button class="t-icon" data-act="min" title="Minimise">–</button>
            <button class="t-icon" data-act="close" title="Close">×</button></div>
            <div class="tutorial-body"></div>`;
        document.body.appendChild(panel);
        TUT.el = panel;
        TUT.body = panel.querySelector('.tutorial-body');

        const btn = document.createElement('button');
        btn.id = 'btn-tutorial';
        btn.className = 'btn';
        btn.textContent = 'TUTORIAL';
        const controls = document.querySelector('.header-controls');
        controls.insertBefore(btn, controls.firstChild);
        TUT.btn = btn;
        btn.addEventListener('click', () => { tutorialToggle(); btn.blur(); });

        panel.addEventListener('click', tutorialOnClick);

        const tip = document.createElement('div');
        tip.id = 'tutorial-tip';
        tip.className = 'tutorial-tip';
        tip.setAttribute('role', 'tooltip');
        tip.hidden = true;
        document.body.appendChild(tip);
        TUT.tip = tip;

        // Glossary tooltips: hover and keyboard focus; a tap toggles it on touch screens
        const termOf = (e) => e.target.closest && e.target.closest('.t-term');
        TUT.body.addEventListener('mouseover', (e) => { const t = termOf(e); if (t) tutorialShowTip(t); });
        TUT.body.addEventListener('mouseout', (e) => { if (termOf(e)) tutorialHideTip(); });
        TUT.body.addEventListener('focusin', (e) => { const t = termOf(e); if (t) tutorialShowTip(t); });
        TUT.body.addEventListener('focusout', (e) => { if (termOf(e)) tutorialHideTip(); });
        TUT.body.addEventListener('click', (e) => {
            const t = termOf(e);
            if (!t) return;
            if (TUT.tipFor === t && e.pointerType === 'touch') tutorialHideTip(); else tutorialShowTip(t);
        });
        TUT.body.addEventListener('scroll', tutorialHideTip);

        // The panel is moved by dragging its header
        const header = panel.querySelector('.tutorial-header');
        header.addEventListener('pointerdown', (e) => {
            if (e.target.closest('button')) return;
            e.preventDefault();
            const r0 = panel.getBoundingClientRect();
            const dx = e.clientX - r0.left;
            const dy = e.clientY - r0.top;
            panel.style.top = `${r0.top}px`;
            panel.style.bottom = 'auto';
            const move = (ev) => {
                panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - dx))}px`;
                panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`;
            };
            const up = () => {
                document.removeEventListener('pointermove', move);
                document.removeEventListener('pointerup', up);
                document.removeEventListener('pointercancel', up);
            };
            document.addEventListener('pointermove', move);
            document.addEventListener('pointerup', up);
            document.addEventListener('pointercancel', up);
        });
    }

    // ==========================================================================
    // 8c. PATCH STORAGE (autosave, SAVE / LOAD as a JSON file)
    // ==========================================================================
    const PATCH_FORMAT = 'oscillatorium-patch';
    const LEGACY_PATCH_FORMAT = 'organum-modulare-patch'; // files saved under the previous name
    const PATCH_VERSION = 1;
    const STORAGE_KEY = 'oscillatorium:autosave';
    const LEGACY_STORAGE_KEY = 'organum-modulare:autosave';
    const MAX_CABLES = 200;
    let autosaveTimer = 0;

    let toastTimer = 0;
    function showToast(message) {
        let el = document.getElementById('toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'toast';
            el.className = 'toast';
            document.body.appendChild(el);
        }
        el.textContent = message;
        el.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('visible'), 3500);
    }

    // The whole state of the rack: cables, knob/select values and module slots
    function serializePatch() {
        const controls = {};
        Object.values(state.modules).forEach(m => {
            const values = {};
            Object.entries(m.controls).forEach(([label, ctl]) => { values[label] = ctl.get(); });
            if (Object.keys(values).length) controls[m.id] = values;
        });
        return {
            format: PATCH_FORMAT,
            version: PATCH_VERSION,
            cables: state.patches.map(p => [p.srcModuleId, p.srcJackId, p.destModuleId, p.destJackId]),
            controls,
            slots: state.slots.slice()
        };
    }

    // Applies a patch object. Unknown modules, jacks and controls are skipped; invalid data throws.
    function applyPatch(data) {
        if (!data || typeof data !== 'object' || (data.format !== PATCH_FORMAT && data.format !== LEGACY_PATCH_FORMAT)) {
            throw new Error('not an Oscillatorium patch file');
        }
        if (data.version !== PATCH_VERSION) {
            throw new Error(`unsupported patch version (${data.version})`);
        }
        if (!Array.isArray(data.cables) || data.cables.length > MAX_CABLES) {
            throw new Error('invalid cable list');
        }

        TUT.busy = true;
        try {
            clearAllPatches();
            resetAllControls();

            Object.entries(data.controls || {}).forEach(([id, values]) => {
                const m = state.modules[id];
                if (!m || !values || typeof values !== 'object') return;
                Object.entries(values).forEach(([label, v]) => {
                    const ctl = Object.prototype.hasOwnProperty.call(m.controls, label) ? m.controls[label] : null;
                    if (!ctl) return;
                    if (ctl.kind === 'knob' && typeof v === 'number' && isFinite(v)) ctl.set(v);
                    else if (ctl.kind === 'select' && typeof v === 'string') ctl.set(v);
                });
            });

            // Slots: accepted only if every module appears exactly once
            const ids = Object.keys(state.modules);
            let slots = data.slots;
            // A patch saved with the other layout (21 or 18 slots) is converted to the current one
            if (Array.isArray(slots) && slots.length !== state.slots.length) {
                const other = Object.keys(LAYOUTS).find(m => LAYOUTS[m].cols * LAYOUTS[m].rows === slots.length);
                if (other && other !== SLOTS.mode && slots.every(x => x === null || typeof x === 'string')) {
                    slots = convertSlots(slots, SLOTS.mode);
                }
            }
            if (Array.isArray(slots) && slots.length === state.slots.length) {
                // Modules that did not exist when the patch was saved (VCO 3) take their default slot, if it is free,
                // otherwise the first free slot that is not taken by a fixed module
                slots = slots.slice();
                const fixedCells = new Set();
                Object.values(state.modules).forEach(m => {
                    if (!m.fixed) return;
                    const at = state.slots.indexOf(m.id);
                    for (let k = 0; k < (m.span || 1); k++) fixedCells.add(at + k);
                });
                ids.forEach(id => {
                    if (slots.includes(id)) return;
                    const d = state.defaultSlots.indexOf(id);
                    if (d >= 0 && slots[d] === null && !fixedCells.has(d)) { slots[d] = id; return; }
                    const free = slots.findIndex((x, i) => x === null && !fixedCells.has(i));
                    if (free >= 0) slots[free] = id;
                });
                const used = slots.filter(s => s !== null);
                // Fixed modules must stay where they are, with their extra slots empty
                const fixedOk = Object.values(state.modules).filter(m => m.fixed).every(m => {
                    const at = state.slots.indexOf(m.id);
                    for (let k = 0; k < (m.span || 1); k++) {
                        if (k === 0 ? slots[at] !== m.id : slots[at + k] !== null) return false;
                    }
                    return true;
                });
                if (fixedOk && used.length === ids.length && ids.every(id => used.includes(id))) {
                    state.slots = slots.slice();
                    state.slots.forEach((id, i) => { if (id) applySlot(id, i); });
                }
            }

            data.cables.forEach(c => {
                if (!Array.isArray(c) || c.length !== 4 || !c.every(x => typeof x === 'string')) return;
                const [am, aj, bm, bj] = c;
                const okA = state.modules[am] && Object.prototype.hasOwnProperty.call(state.modules[am].jacks, aj);
                const okB = state.modules[bm] && Object.prototype.hasOwnProperty.call(state.modules[bm].jacks, bj);
                if (okA && okB) connectPatch(am, aj, bm, bj);
            });
        } finally {
            TUT.busy = false;
        }
        showCustomPreset();
        renderCables();
        tutorialRefresh();
        scheduleAutosave();
    }

    function showCustomPreset() {
        const sel = document.getElementById('preset-select');
        if (!sel) return;
        if (!sel.querySelector('option[value="custom"]')) {
            const opt = document.createElement('option');
            opt.value = 'custom';
            opt.textContent = 'CUSTOM PATCH';
            sel.appendChild(opt);
        }
        sel.value = 'custom';
    }

    function scheduleAutosave() {
        if (!state.isStarted) return;
        clearTimeout(autosaveTimer);
        autosaveTimer = setTimeout(() => {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(serializePatch()));
            } catch (e) { /* storage unavailable or full: autosave is best-effort */ }
        }, 400);
    }

    // Restores the last autosaved patch. Returns false if there is none or it is invalid.
    function restoreAutosave() {
        let raw = null;
        try { raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY); } catch (e) { return false; }
        if (!raw) return false;
        try {
            applyPatch(JSON.parse(raw));
            return true;
        } catch (e) {
            console.warn('Autosave ignored:', e);
            return false;
        }
    }

    function exportPatch() {
        const blob = new Blob([JSON.stringify(serializePatch(), null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'oscillatorium-patch.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Patch saved as oscillatorium-patch.json');
    }

    function importPatchFile(file) {
        if (!file) return;
        if (file.size > 1024 * 1024) { showToast('Load failed: file too large'); return; }
        file.text().then(text => {
            applyPatch(JSON.parse(text));
            showToast(`Patch loaded: ${file.name}`);
        }).catch(err => {
            showToast(`Load failed: ${err.message}`);
        });
    }

    // ==========================================================================
    // 8d. MIDI INPUT (Web MIDI API)
    // ==========================================================================
    // Note on/off, pitch bend (±2 semitones) and "all notes off". Velocity is not used.
    // MIDI note 60 (C4) is the same as the virtual-keyboard C4, and the - OCT / + OCT buttons
    // transpose the MIDI notes too.
    const MIDI_KEY = 'oscillatorium:midi';
    const LEGACY_MIDI_KEY = 'organum-modulare:midi';
    const MIDI = { access: null, deviceId: 'all', channel: 0, held: new Set(), bend: 0 };

    function midiSetStatus(text) {
        const el = document.getElementById('midi-status');
        if (el) el.textContent = text;
    }

    function midiSaveSettings() {
        try {
            localStorage.setItem(MIDI_KEY, JSON.stringify({ enabled: !!MIDI.access, device: MIDI.deviceId, channel: MIDI.channel }));
        } catch (e) { /* best-effort */ }
    }

    function midiAllNotesOff() {
        [...MIDI.held].forEach(idx => triggerNoteOff(idx));
        MIDI.held.clear();
    }

    function midiNoteOn(note) {
        const idx = note - 60;
        MIDI.held.add(idx);
        triggerNoteOn(idx);
    }

    function midiNoteOff(note) {
        const idx = note - 60;
        if (!MIDI.held.delete(idx)) return;
        triggerNoteOff(idx);
    }

    function onMidiMessage(e) {
        if (!state.isStarted || !e.data || e.data.length < 1) return;
        if (MIDI.deviceId !== 'all' && e.target && e.target.id !== MIDI.deviceId) return;
        const status = e.data[0];
        if (status >= 0xF0) return; // system messages (clock, active sensing...)
        const type = status & 0xF0;
        const channel = (status & 0x0F) + 1;
        if (MIDI.channel !== 0 && channel !== MIDI.channel) return;
        const d1 = e.data[1] || 0;
        const d2 = e.data[2] || 0;

        if (type === 0x90) {
            if (d2 > 0) midiNoteOn(d1); else midiNoteOff(d1);
        } else if (type === 0x80) {
            midiNoteOff(d1);
        } else if (type === 0xE0) {
            const value = (d2 << 7) | d1; // 14 bit, 8192 = centre
            const kbd = state.modules['kbd1'];
            if (kbd) kbd.setBend(((value - 8192) / 8192) * 2);
        } else if (type === 0xB0 && d1 === 1) {
            const kbd = state.modules['kbd1'];
            if (kbd) kbd.setControl('MOD WHEEL', d2 / 127); // modulation wheel (CC 1)
            scheduleAutosave();
        } else if (type === 0xB0 && (d1 === 123 || d1 === 120)) {
            midiAllNotesOff(); // All Notes Off / All Sound Off
        }
    }

    function midiRefreshDevices() {
        const select = document.getElementById('midi-device');
        if (!MIDI.access || !select) return;
        const inputs = [...MIDI.access.inputs.values()].filter(i => i.state !== 'disconnected');
        MIDI.access.inputs.forEach(input => { input.onmidimessage = onMidiMessage; });

        select.innerHTML = '';
        const all = document.createElement('option');
        all.value = 'all';
        all.textContent = 'All inputs';
        select.appendChild(all);
        inputs.forEach(i => {
            const opt = document.createElement('option');
            opt.value = i.id;
            opt.textContent = i.name || i.id;
            select.appendChild(opt);
        });
        if (MIDI.deviceId !== 'all' && !inputs.some(i => i.id === MIDI.deviceId)) {
            MIDI.deviceId = 'all';
            midiAllNotesOff(); // the selected device went away: do not leave notes hanging
        }
        select.value = MIDI.deviceId;
        midiSetStatus(inputs.length === 0 ? 'no MIDI device found' :
                      `${inputs.length} input${inputs.length > 1 ? 's' : ''}`);
    }

    async function enableMidi() {
        if (MIDI.access) return;
        if (!navigator.requestMIDIAccess) {
            midiSetStatus('MIDI is not supported by this browser');
            return;
        }
        try {
            MIDI.access = await navigator.requestMIDIAccess({ sysex: false });
        } catch (e) {
            MIDI.access = null;
            midiSetStatus('MIDI access denied');
            return;
        }
        MIDI.access.onstatechange = () => {
            const before = MIDI.held.size;
            midiRefreshDevices();
            if (before) midiAllNotesOff();
        };
        document.getElementById('btn-midi').hidden = true;
        document.getElementById('midi-device').hidden = false;
        document.getElementById('midi-channel').hidden = false;
        document.getElementById('midi-channel').value = String(MIDI.channel);
        midiRefreshDevices();
        midiSaveSettings();
    }

    function setupMidi() {
        const btn = document.getElementById('btn-midi');
        const dev = document.getElementById('midi-device');
        const ch = document.getElementById('midi-channel');
        if (!btn || !dev || !ch) return;

        ch.innerHTML = '<option value="0">Omni</option>' +
            Array.from({ length: 16 }, (_, i) => `<option value="${i + 1}">Ch ${i + 1}</option>`).join('');

        btn.addEventListener('click', () => { enableMidi(); btn.blur(); });
        dev.addEventListener('change', () => {
            midiAllNotesOff();
            MIDI.deviceId = dev.value;
            midiSaveSettings();
            dev.blur();
        });
        ch.addEventListener('change', () => {
            midiAllNotesOff();
            MIDI.channel = parseInt(ch.value, 10);
            midiSaveSettings();
            ch.blur();
        });

        try {
            const saved = JSON.parse(localStorage.getItem(MIDI_KEY) || localStorage.getItem(LEGACY_MIDI_KEY) || 'null');
            if (saved) {
                if (typeof saved.device === 'string') MIDI.deviceId = saved.device;
                if (Number.isInteger(saved.channel) && saved.channel >= 0 && saved.channel <= 16) MIDI.channel = saved.channel;
                MIDI.autoEnable = !!saved.enabled;
            }
        } catch (e) { /* ignore unreadable settings */ }
    }

    // ==========================================================================
    // 9. STARTUP & CONTROLS BINDING
    // ==========================================================================

    const btnStart = document.getElementById('btn-start');
    const btnReset = document.getElementById('btn-reset');
    const presetSelect = document.getElementById('preset-select');

    btnStart.addEventListener('click', async () => {
        btnStart.disabled = true; // avoids a second click while the ladder filter code is loading
        initAudioContext();
        await loadLadderWorklet();
        state.isStarted = true;

        // Initialize audio modules
        buildSynthRack();
        initKeyboard();
        initWheels();

        // Last session if there is one, otherwise the default preset (BASIC SYNTH)
        if (!restoreAutosave()) loadPreset('basic');

        // UI Updates
        btnStart.disabled = true;
        btnStart.innerText = 'SYNTH ACTIVE';
        btnStart.classList.remove('pulse');
        btnReset.disabled = false;
        presetSelect.disabled = false;
        ['btn-save', 'btn-load', 'btn-midi'].forEach(id => { document.getElementById(id).disabled = false; });
        updateMuteButtons();
        updateDriftButton();
        if (MIDI.autoEnable) enableMidi();
        tutorialRefresh();
    });

    btnReset.addEventListener('click', () => {
        if (!state.isStarted) return;
        clearAllPatches();
        loadPreset('basic');
        presetSelect.value = 'basic';
    });

    try { state.drift = localStorage.getItem('oscillatorium:drift') !== 'off'; } catch (e) { /* storage not available */ }
    document.getElementById('btn-drift').addEventListener('click', (e) => {
        if (!state.isStarted) return;
        state.drift = !state.drift;
        try { localStorage.setItem('oscillatorium:drift', state.drift ? 'on' : 'off'); } catch (err) { /* ignore */ }
        updateDriftButton();
        e.currentTarget.blur();
    });

    document.getElementById('btn-mute').addEventListener('click', (e) => {
        if (state.isStarted) setMuted(!state.muted);
        e.currentTarget.blur();
    });

    document.getElementById('btn-save').addEventListener('click', () => {
        if (state.isStarted) exportPatch();
    });
    const patchFileInput = document.getElementById('patch-file');
    document.getElementById('btn-load').addEventListener('click', () => {
        if (state.isStarted) patchFileInput.click();
    });
    patchFileInput.addEventListener('change', () => {
        importPatchFile(patchFileInput.files[0]);
        patchFileInput.value = ''; // allows loading the same file again
    });

    // Knob drags, select changes and resets are all followed by an autosave
    ['pointerup', 'change', 'dblclick'].forEach(type => document.addEventListener(type, scheduleAutosave));

    presetSelect.addEventListener('change', (e) => {
        if (!state.isStarted) return;
        loadPreset(e.target.value);
    });

    setupTutorial();
    setupMidi();

    // Fit to the screen: the whole interface is scaled with a single factor (CSS transform).
    // Widths: always, when the window is narrower than the rack. Heights: only on touch screens
    // (coarse pointer), where scrolling the page is awkward; with a mouse the page scrolls as before.
    // The factor is never above 1 (1.6 on touch screens) and never below 0.35. Pointer coordinates are divided by state.scale.
    const MAX_TOUCH_SCALE = 1.6;
    function fitToScreen() {
        const wrap = document.getElementById('scale-wrap');
        const chassis = document.getElementById('app-container');
        if (!wrap || !chassis) return;
        const vw = document.documentElement.clientWidth, vh = window.innerHeight;
        const w = chassis.offsetWidth, h = chassis.offsetHeight;
        const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        let k = Math.min(1, (vw - 8) / w);
        if (coarse) k = Math.min((vw - 8) / w, (vh - 8) / h, MAX_TOUCH_SCALE);
        k = Math.max(0.35, Math.floor(k * 1000) / 1000);
        state.scale = k;
        chassis.style.transform = k === 1 ? '' : `scale(${k})`;
        wrap.style.width = `${Math.round(w * k)}px`;
        wrap.style.height = `${Math.round(h * k)}px`;
        document.body.classList.toggle('is-scaled', k !== 1);
        if (state.isStarted) renderCables();
        if (typeof tutorialPlace === 'function' && TUT && TUT.el && TUT.open) tutorialPlace();
    }
    // Layout (tall/wide) follows the shape of the window; the change is made before fitting
    function relayout() {
        const m = chooseLayout();
        if (m !== SLOTS.mode) setLayout(m); else fitToScreen();
    }
    window.addEventListener('resize', relayout);
    if (window.ResizeObserver) new ResizeObserver(() => fitToScreen()).observe(document.getElementById('app-container')); // the interface may change its own size
    window.addEventListener('orientationchange', () => setTimeout(relayout, 200));
    relayout();

    // Full screen button (only where the browser offers it)
    const btnFull = document.getElementById('btn-fullscreen');
    if (btnFull && document.fullscreenEnabled) {
        btnFull.hidden = false;
        btnFull.addEventListener('click', (e) => {
            if (document.fullscreenElement) document.exitFullscreen();
            else document.documentElement.requestFullscreen().catch(() => { /* refused by the browser */ });
            e.currentTarget.blur();
        });
        document.addEventListener('fullscreenchange', () => {
            btnFull.textContent = document.fullscreenElement ? 'EXIT FULL' : 'FULL';
            setTimeout(relayout, 100);
        });
    }

    // Redraw cables on window resize
    window.addEventListener('resize', () => {
        if (state.isStarted) renderCables();
    });

    // Service worker (installable app, offline use): only over http(s), never from a file:// page
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('sw.js').catch(() => { /* the app works without it */ });
        });
    }
});
