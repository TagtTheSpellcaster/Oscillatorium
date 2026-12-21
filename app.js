/**
 * VINTAGE MODULAR SYNTHESIZER - WEB AUDIO ENGINE & INTERFACE
 * Standard ES6+ Vanilla JavaScript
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
            AUDIO: '#e74c3c', // Rosso
            CV: '#f1c40f',    // Giallo
            GATE: '#2ecc71'   // Verde
        }
    };

    // Stato del tutorial integrato (vedi sezione 8b)
    const TUT = {
        open: false, lesson: null, intro: false, step: 0, busy: false, noteSeen: false,
        completed: new Set(), hintPatches: new Set(), placed: false, raf: 0,
        el: null, body: null, btn: null
    };

    const state = {
        audioCtx: null,
        isStarted: false,
        octaveOffset: 0, // Ottava di base tastiera (0 = C4)
        modules: {},
        patches: [], // Lista connessioni attive
        dragCable: null, // Dati cavo in fase di trascinamento
        dragModule: null, // Dati modulo in fase di drag
        slots: [], // id del modulo in ciascuno slot del rack (null = libero)
        activeNotes: new Set()
    };

    // Mappatura tasti fisici PC -> semitoni da C, per event.code (posizione fisica del tasto,
    // indipendente dal layout). Semicolon e Quote sono la posizione di ò e à sulla tastiera italiana.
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
            // Controlli regolabili del modulo (manopole e selettori), per etichetta:
            // { set(valore), reset() }. Usati dai preset per ripristinare o impostare i valori.
            this.controls = {};
        }

        resetControls() {
            Object.values(this.controls).forEach(c => c.reset());
        }

        setControl(label, value) {
            if (this.controls[label]) this.controls[label].set(value);
        }

        registerSelectControl(label, select, defaultValue, apply) {
            const set = (v) => {
                select.value = v;
                apply(v);
            };
            this.controls[label] = { set, reset: () => set(defaultValue) };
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

        // Unisce tutte le righe di jack del pannello in una sola (risparmia altezza)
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
                param, // Se presente, è un AudioParam per CV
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

        // taper: 'linear' (default) oppure 'log' (esponenziale, richiede min > 0).
        // Con 'log' la corsa della manopola è proporzionale al rapporto tra le frequenze, non alla differenza.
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

            // Logica di Interazione Manopola
            let currentValue = value;

            // Conversione valore <-> posizione normalizzata della manopola (0-1)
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
                const sensitivity = e.shiftKey ? 0.001 : 0.005; // Shift per regolazione fine
                // Si muove la posizione normalizzata: per taper lineare equivale al calcolo precedente
                const norm = Math.max(0, Math.min(1, toNorm(startVal) + deltaY * sensitivity));
                let newVal = Math.max(min, Math.min(max, fromNorm(norm)));
                
                // Snap a step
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
                onChange(currentValue);
            };
            this.controls[label] = { set: setValue, reset: () => setValue(value) };

            // Reset al doppio click
            knobContainer.addEventListener('dblclick', () => setValue(value));

            return group;
        }
    }

    // --- 1. VCO MODULE ---
    class VCOModule extends BaseModule {
        constructor(id, x, y, title = 'VCO') {
            super(id, title, x, y);
            
            this.osc = state.audioCtx.createOscillator();
            this.baseOctave = 0;
            this.detuneValue = 0;
            this.osc.type = 'sawtooth';
            this.osc.frequency.setValueAtTime(261.63, state.audioCtx.currentTime); // C4
            this.osc.start();

            // Modulatore Frequenza (CV In converter)
            this.cvGain = state.audioCtx.createGain();
            this.cvGain.gain.value = 1200; // 1V/Octave -> 1200 cents/V
            this.cvGain.connect(this.osc.detune);

            this.outputGain = state.audioCtx.createGain();
            this.outputGain.gain.value = 0.8;
            this.osc.connect(this.outputGain);

            // Ingresso di modulazione (vibrato, FM lenta, inviluppo di pitch), separato da PITCH CV.
            // PITCH CV resta 1V/ottava (1200 cents per unità) per la tastiera; MOD CV ha una
            // profondità regolabile in cents per unità di CV (manopola MOD DEPTH).
            this.modGain = state.audioCtx.createGain();
            this.modGain.gain.value = 30; // ±30 cents con segnale in ingresso di ampiezza 1
            this.modGain.connect(this.osc.detune);

            this.registerJack('cvPitch', 'PITCH CV', CONFIG.jackTypes.CV_IN, this.cvGain);
            this.registerJack('cvMod', 'MOD CV', CONFIG.jackTypes.CV_IN, this.modGain);
            this.registerJack('audioOut', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.outputGain);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            // Waveform Selector
            const waveGroup = document.createElement('div');
            waveGroup.className = 'control-group';
            waveGroup.innerHTML = '<span class="control-label">WAVEFORM</span>';
            const select = document.createElement('select');
            select.className = 'module-select';
            select.innerHTML = `
                <option value="sawtooth">SAW</option>
                <option value="square">SQUARE</option>
                <option value="triangle">TRI</option>
                <option value="sine">SINE</option>
            `;
            select.addEventListener('change', (e) => { this.osc.type = e.target.value; });
            this.registerSelectControl('WAVEFORM', select, 'sawtooth', (v) => { this.osc.type = v; });
            waveGroup.appendChild(select);
            content.appendChild(waveGroup);

            // Octave & Detune Knobs
            const knobOct = this.createKnobElement('OCTAVE', -2, 2, 0, 1, (val) => {
                this.baseOctave = val;
                this.updateFrequency();
            });
            const knobDetune = this.createKnobElement('DETUNE', -50, 50, 0, 0.1, (val) => {
                this.osc.detune.setValueAtTime(val, state.audioCtx.currentTime);
            });

            content.appendChild(knobOct);
            const knobMod = this.createKnobElement('MOD DEPTH (CENT)', 0, 200, 30, 1, (val) => {
                this.modGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });

            content.appendChild(knobDetune);
            content.appendChild(knobMod);

            // Jacks Row
            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('cvPitch'));
            jacksRow.appendChild(this.createJackElement('cvMod'));
            content.appendChild(jacksRow);

            const jacksRow2 = document.createElement('div');
            jacksRow2.className = 'jacks-row';
            jacksRow2.appendChild(this.createJackElement('audioOut'));
            content.appendChild(jacksRow2);

            panel.appendChild(content);
        }

        updateFrequency() {
            const freq = 261.63 * Math.pow(2, this.baseOctave);
            this.osc.frequency.setValueAtTime(freq, state.audioCtx.currentTime);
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
            this.cvGain.gain.value = 2400; // Sensibilità modulazione filtro in Cents
            this.cvGain.connect(this.filter.detune);

            this.registerJack('audioIn', 'AUDIO IN', CONFIG.jackTypes.AUDIO_IN, this.filter);
            this.registerJack('cvCutoff', 'CUTOFF CV', CONFIG.jackTypes.CV_IN, this.cvGain);
            this.registerJack('audioOut', 'AUDIO OUT', CONFIG.jackTypes.AUDIO_OUT, this.filter);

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
            `;
            select.addEventListener('change', (e) => { this.filter.type = e.target.value; });
            this.registerSelectControl('TYPE', select, 'lowpass', (v) => { this.filter.type = v; });
            typeGroup.appendChild(select);
            content.appendChild(typeGroup);

            // Cutoff & Resonance Knobs
            const knobCutoff = this.createKnobElement('CUTOFF', 20, 12000, 1000, 1, (val) => {
                this.filter.frequency.setValueAtTime(val, state.audioCtx.currentTime);
            }, 'log');
            const knobRes = this.createKnobElement('RESONANCE', 0, 20, 1, 0.1, (val) => {
                this.filter.Q.setValueAtTime(val, state.audioCtx.currentTime);
            });

            content.appendChild(knobCutoff);
            content.appendChild(knobRes);

            // Jacks
            const jacksRow1 = document.createElement('div');
            jacksRow1.className = 'jacks-row';
            jacksRow1.appendChild(this.createJackElement('audioIn'));
            jacksRow1.appendChild(this.createJackElement('cvCutoff'));

            const jacksRow2 = document.createElement('div');
            jacksRow2.className = 'jacks-row';
            jacksRow2.appendChild(this.createJackElement('audioOut'));

            content.appendChild(jacksRow1);
            content.appendChild(jacksRow2);

            panel.appendChild(content);
        }
    }

    // --- 3. VCA MODULE ---
    class VCAModule extends BaseModule {
        constructor(id, x, y) {
            super(id, 'VCA', x, y);

            this.gainNode = state.audioCtx.createGain();
            this.gainNode.gain.value = 0.0; // Inizialmente silente, controllato da CV/Envelope

            this.cvAmountGain = state.audioCtx.createGain();
            this.cvAmountGain.gain.value = 1.0;
            // Il guadagno effettivo è clamp(INITIAL GAIN + CV * CV AMOUNT), applicato al parametro gain:
            // senza limite un LFO bipolare porterebbe il guadagno sotto zero (inversione di fase,
            // non tremolo). Il WaveShaper (curva su [-1, 1]: -1 -> 0, 0 -> 0, 1 -> 1; fuori
            // intervallo resta al valore estremo) tiene il guadagno tra 0 e 1.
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

            // Il modulo genera una costante DC (valore 1) la cui ampiezza è modulata dal profilo envelope
            this.constantSource = state.audioCtx.createConstantSource();
            this.constantSource.offset.value = 1.0;
            this.constantSource.start();

            this.envGain = state.audioCtx.createGain();
            this.envGain.gain.value = 0.0;
            this.constantSource.connect(this.envGain);

            // Virtual Receiver per Trigger Gate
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
            param.cancelScheduledValues(now);

            if (active) {
                // Attack Phase
                param.setValueAtTime(param.value, now);
                param.linearRampToValueAtTime(1.0, now + Math.max(0.005, this.attack));
                // Decay to Sustain Phase
                param.linearRampToValueAtTime(this.sustain, now + Math.max(0.005, this.attack) + Math.max(0.005, this.decay));
            } else {
                // Release Phase
                param.setValueAtTime(param.value, now);
                param.linearRampToValueAtTime(0.0, now + Math.max(0.005, this.release));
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
            waveGroup.appendChild(select);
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
            this.masterGain.gain.value = 0.7; // Output di sicurezza

            this.limiter = state.audioCtx.createDynamicsCompressor();
            this.limiter.threshold.value = -1.0;
            this.limiter.knee.value = 0.0;
            this.limiter.ratio.value = 20.0;
            this.limiter.attack.value = 0.001;
            this.limiter.release.value = 0.1;

            this.masterGain.connect(this.limiter);
            this.limiter.connect(state.audioCtx.destination);

            // Rilevatore di livello per il LED SIGNAL: presa in parallelo dopo il volume, non altera il segnale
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
                const on = peak > 0.0005; // circa -66 dBFS
                if (on !== ledOn) {
                    const led = this.element && this.element.querySelector('#master-led');
                    if (led) {
                        ledOn = on;
                        led.classList.toggle('active', on);
                    }
                }
                requestAnimationFrame(updateLed);
            };
            requestAnimationFrame(updateLed); // il primo frame arriva dopo render(): il LED esiste già

            this.registerJack('audioIn', 'AUDIO IN', CONFIG.jackTypes.AUDIO_IN, this.masterGain);

            this.render();
        }

        render() {
            const panel = this.renderBase();
            const content = document.createElement('div');
            content.className = 'module-content';

            const knobVol = this.createKnobElement('VOLUME', 0, 1, 0.7, 0.01, (val) => {
                this.masterGain.gain.setValueAtTime(val, state.audioCtx.currentTime);
            });

            // LED Indicatore Audio Attivo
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
            const length = Math.floor(ctx.sampleRate * 2); // 2 secondi di rumore in loop

            const white = new Float32Array(length);
            const pink = new Float32Array(length);
            // Rumore rosa: filtro di Paul Kellet (approssimazione a -3 dB/ottava)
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
            typeGroup.appendChild(select);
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

    // --- 9. ATTENUATOR / OFFSET MODULE (due canali) ---
    // Ogni canale: uscita = ingresso * LEVEL + OFFSET. LEVEL è bipolare (attenuverter):
    // valori negativi invertono il segnale. Senza cavo in ingresso il canale è una sorgente di CV fissa.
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

            // Anello di feedback: delay -> filtro passa-basso (smorza le alte ad ogni ripetizione)
            // -> guadagno di feedback (massimo 0.95: sotto 1 le ripetizioni decadono sempre) -> delay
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

            // Tempo in scala logaritmica; il cambio è raccordato per evitare click e glissati bruschi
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

            // Generatore segnale CV Pitch Constant
            this.cvPitchSource = state.audioCtx.createConstantSource();
            this.cvPitchSource.offset.value = 0;
            this.cvPitchSource.start();

            // Virtual Gate Output Trigger: più bersagli possibili (un cavo gate per ogni ADSR collegato)
            this.gateTargets = new Set();

            this.registerJack('pitchOut', 'PITCH CV', CONFIG.jackTypes.CV_OUT, this.cvPitchSource);
            this.registerJack('gateOut', 'GATE OUT', CONFIG.jackTypes.GATE_OUT, {
                connectGate: (target) => {
                    this.gateTargets.add(target);
                    // Cavo collegato mentre un tasto è premuto: il bersaglio parte subito in gate-on
                    if (state.activeNotes.size > 0 && typeof target.triggerGate === 'function') {
                        target.triggerGate(true);
                    }
                },
                disconnectGate: (target) => {
                    // Rimuove solo il bersaglio del cavo scollegato; gli altri cavi gate restano attivi
                    if (this.gateTargets.delete(target) && typeof target.triggerGate === 'function') {
                        target.triggerGate(false); // evita un inviluppo bloccato in sustain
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
            infoText.innerText = 'CONTROLLA PITCH E GATE TRAMITE LA TASTIERA IN BASSO.';
            content.appendChild(infoText);

            const jacksRow = document.createElement('div');
            jacksRow.className = 'jacks-row';
            jacksRow.appendChild(this.createJackElement('pitchOut'));
            jacksRow.appendChild(this.createJackElement('gateOut'));
            content.appendChild(jacksRow);

            panel.appendChild(content);
        }

        // Converte l'indice di nota (relativo a C4) in CV 1V/ottava: 12 semitoni = 1 V
        setPitch(noteIndex) {
            this.cvPitchSource.offset.setValueAtTime(noteIndex / 12.0, state.audioCtx.currentTime);
        }

        playNote(noteIndex) {
            this.setPitch(noteIndex);

            // Invia segnale Gate On
            this.gateTargets.forEach(target => {
                if (typeof target.triggerGate === 'function') target.triggerGate(true);
            });
        }

        stopNote() {
            // Invia segnale Gate Off
            this.gateTargets.forEach(target => {
                if (typeof target.triggerGate === 'function') target.triggerGate(false);
            });
        }
    }

    // ==========================================================================
    // 4. PATCH & CABLE SYSTEM
    // ==========================================================================

    // Le coordinate sono relative all'origine dell'SVG dei cavi (bordo del padding del rack),
    // non al bordo esterno del rack: il rack ha un bordo di 3 px che altrimenti sfalserebbe i cavi.
    function getJackCoordinates(jackElement) {
        const svgRect = document.getElementById('cable-canvas').getBoundingClientRect();
        const jackRect = jackElement.getBoundingClientRect();
        return {
            x: jackRect.left + jackRect.width / 2 - svgRect.left,
            y: jackRect.top + jackRect.height / 2 - svgRect.top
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

    // Normalizza la direzione: restituisce { src, dest } con src = uscita e dest = ingresso,
    // indipendentemente dall'ordine in cui l'utente ha trascinato il cavo. null se incompatibili.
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

        // Verifica se la connessione esiste già
        const exists = state.patches.some(p => 
            p.srcModuleId === srcModuleId && p.srcJackId === srcJackId &&
            p.destModuleId === destModuleId && p.destJackId === destJackId
        );
        if (exists) return false;

        // Connessione AudioNode o Logic Gate
        if (srcJack.type === CONFIG.jackTypes.GATE_OUT) {
            srcJack.audioNode.connectGate(destJack.audioNode);
        } else {
            srcJack.audioNode.connect(destJack.audioNode);
        }

        // Marca Jack Graficamente
        srcJack.element.classList.add('connected');
        destJack.element.classList.add('connected');

        // Aggiungi a registro patch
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

        // Scollegamento Web Audio
        try {
            if (srcJack.type === CONFIG.jackTypes.GATE_OUT) {
                srcJack.audioNode.disconnectGate(destJack.audioNode);
            } else {
                srcJack.audioNode.disconnect(destJack.audioNode);
            }
        } catch (e) {
            console.warn('Disconnessione nodo audio:', e);
        }

        state.patches.splice(idx, 1);
        tutorialRefresh();

        // Aggiorna stato visuale dei Jack se non hanno altri cavi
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

    // Punti di controllo della curva: morbida, "gravitazionale" verso il basso
    function getBezierControls(p1, p2) {
        const dx = Math.abs(p2.x - p1.x);
        const dy = Math.abs(p2.y - p1.y);
        const slack = Math.max(dy * 0.5, Math.min(dx * 0.5, 150)) + 40;

        // La curva sta nell'inviluppo dei punti di controllo: li si limita all'area visibile,
        // così il cavo non esce dal rack (e non viene tagliato) sotto la fila inferiore.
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

    // Distanza minima tra il punto (x, y) e il cavo, campionando la Bézier cubica in segmenti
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

    // Restituisce l'id del cavo più vicino al puntatore entro la tolleranza (px), o null.
    // I cavi non ricevono eventi del puntatore (non devono coprire manopole e select),
    // quindi hover e doppio click usano questo test geometrico.
    function findCableAt(clientX, clientY, tolerance = 7) {
        const svgRect = document.getElementById('cable-canvas').getBoundingClientRect();
        const x = clientX - svgRect.left;
        const y = clientY - svgRect.top;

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

        // Renderizza Cavi Permanenti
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

            // Il doppio click per rimuovere il cavo è gestito da setupInteractionListeners (hit-test geometrico)
            if (patch.id === state.hoverPatchId) path.classList.add('cable-hover');
            if (TUT.hintPatches.has(patch.id)) path.classList.add('cable-hint');

            svg.appendChild(path);
        });

        // Renderizza Cavo in Trascinamento D&D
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

        // --- INTERAZIONE JACKS (PULL CABLE) ---
        // Con il touch il puntatore resta "catturato" dall'elemento di partenza, quindi al rilascio
        // e.target non è il jack sotto il dito: si risale al jack con elementsFromPoint.
        function jackFromPoint(x, y) {
            const stack = document.elementsFromPoint(x, y);
            for (const el of stack) {
                const jack = el.closest ? el.closest('.jack') : null;
                if (jack) return jack;
            }
            return null;
        }

        // Evidenzia i jack a cui il cavo in trascinamento può collegarsi (in qualunque direzione)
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
            void jackEl.offsetWidth; // riavvia l'animazione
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

            // Soglia di 4 px: un semplice click (o il doppio click su un cavo vicino al jack)
            // non deve avviare il trascinamento né rigenerare gli elementi SVG
            if (!state.dragCable.moved) {
                const d = Math.hypot(e.clientX - state.dragCable.startClient.x, e.clientY - state.dragCable.startClient.y);
                if (d < 4) return;
                state.dragCable.moved = true;
            }

            const svgRect = document.getElementById('cable-canvas').getBoundingClientRect();
            state.dragCable.currentPos = {
                x: e.clientX - svgRect.left,
                y: e.clientY - svgRect.top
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

        // --- INTERAZIONE CAVI: HOVER E RIMOZIONE ---
        // I cavi hanno pointer-events: none, così non bloccano manopole, select e jack su cui passano.
        // Evidenziazione e rimozione (doppio click) si basano su findCableAt, che misura la distanza
        // dal cavo. Sui controlli (jack, manopole, select) il doppio click mantiene il suo significato
        // (es. reset della manopola) e non rimuove cavi.
        const CONTROL_SELECTOR = '.jack, .knob-container, select';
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

        // --- SPOSTAMENTO MODULI: si trascina dalla barra del titolo e si rilascia su uno slot ---
        // Slot libero: il modulo vi si sposta. Slot occupato: i due moduli si scambiano di posto.
        rack.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const header = e.target.closest('.module-header');
            if (!header) return;
            const panel = header.closest('.module-panel');
            const moduleId = panel.id.replace('module-', '');
            const module = state.modules[moduleId];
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
                const newX = Math.max(0, Math.min(maxX, initialX + moveEv.clientX - startX));
                const newY = Math.max(0, Math.min(maxY, initialY + moveEv.clientY - startY));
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

    function initKeyboard() {
        const kbContainer = document.getElementById('virtual-keyboard');
        kbContainer.innerHTML = '';

        const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        const totalKeys = 24; // 2 Ottave completi

        let whiteKeyCount = 0;

        for (let i = 0; i < totalKeys; i++) {
            const noteName = notes[i % 12];
            const isBlack = noteName.includes('#');

            const keyEl = document.createElement('div');
            keyEl.dataset.noteIndex = i;

            if (!isBlack) {
                keyEl.className = 'key-white';
                keyEl.innerText = `${noteName}`;
                whiteKeyCount++;
            } else {
                keyEl.className = 'key-black';
                // Il tasto nero è centrato sul confine tra il bianco precedente e il successivo:
                // whiteKeyCount = bianchi già creati, quindi il confine sta a whiteKeyCount/14 della larghezza.
                // Il centraggio orizzontale (translateX(-50%)) è in style.css.
                keyEl.style.left = `${whiteKeyCount * (100 / 14)}%`;
            }

            // Mouse / Touch Eventi Tastiera
            keyEl.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                initAudioContext();
                triggerNoteOn(i);
            });

            keyEl.addEventListener('pointerup', () => triggerNoteOff(i));
            keyEl.addEventListener('pointerleave', () => triggerNoteOff(i));
            keyEl.addEventListener('pointercancel', () => triggerNoteOff(i));

            kbContainer.appendChild(keyEl);
        }

        // --- Tastiera Fisica PC ---
        // Tasti fisici premuti e accettati come note: il keyup viene elaborato solo per questi,
        // così un keyup di un tasto ignorato (select a fuoco) non rilascia note tenute con il mouse.
        const heldPhysicalKeys = new Set();

        function isTypingTarget(target) {
            return !!(target && target.closest && target.closest('select, input, textarea, [contenteditable="true"]'));
        }

        window.addEventListener('keydown', (e) => {
            if (e.repeat || !state.isStarted) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return; // non intercettare le scorciatoie del browser
            if (isTypingTarget(e.target)) return;           // select/input a fuoco: type-ahead nativo, nessuna nota
            const code = e.code;
            if (KEYMAP[code] !== undefined) {
                e.preventDefault(); // evita, ad esempio, la ricerca rapida di Firefox con ' o /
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

        // Dopo una scelta in un <select> il focus viene rilasciato, così la tastiera fisica
        // torna subito a suonare le note senza ulteriori click
        document.addEventListener('change', (e) => {
            if (e.target && e.target.tagName === 'SELECT') e.target.blur();
        });

        // Ottave
        document.getElementById('btn-octave-down').addEventListener('click', () => {
            state.octaveOffset = Math.max(-2, state.octaveOffset - 1);
            document.getElementById('octave-display').innerText = `OTTAVA: ${4 + state.octaveOffset}`;
        });
        document.getElementById('btn-octave-up').addEventListener('click', () => {
            state.octaveOffset = Math.min(2, state.octaveOffset + 1);
            document.getElementById('octave-display').innerText = `OTTAVA: ${4 + state.octaveOffset}`;
        });
    }

    function triggerNoteOn(noteIndex) {
        TUT.noteSeen = true;
        tutorialRefresh();
        state.activeNotes.add(noteIndex);
        highlightKey(noteIndex, true);

        const calculatedIndex = noteIndex + (state.octaveOffset * 12);
        const kbdModule = state.modules['kbd1'];
        if (kbdModule) {
            kbdModule.playNote(calculatedIndex);
        }
    }

    function triggerNoteOff(noteIndex) {
        const wasActive = state.activeNotes.delete(noteIndex);
        highlightKey(noteIndex, false);
        if (!wasActive) return; // rilascio di una nota non premuta (es. pointerleave): niente da fare

        if (state.activeNotes.size === 0) {
            const kbdModule = state.modules['kbd1'];
            if (kbdModule) {
                kbdModule.stopNote();
            }
        } else {
            // Restano note tenute: il pitch torna all'ultima premuta tra queste, senza nuovo gate (legato)
            const kbdModule = state.modules['kbd1'];
            const lastHeld = Array.from(state.activeNotes).pop();
            if (kbdModule) kbdModule.setPitch(lastHeld + state.octaveOffset * 12);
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
        // Disconnetti tutti i cavi
        [...state.patches].forEach(p => disconnectPatch(p.id));
    }

    // Riporta tutte le manopole e i selettori ai valori iniziali
    function resetAllControls() {
        Object.values(state.modules).forEach(m => m.resetControls());
    }

    function loadPreset(name) {
        clearAllPatches();
        resetAllControls(); // ogni preset parte dai valori iniziali, così INIT è un vero reset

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
            state.modules['lfo1'].setControl('RATE (HZ)', 5.5); // velocità tipica di un vibrato
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('adsr1', 'envOut', 'vca1', 'cvIn');
            connectPatch('vcf1', 'audioOut', 'vca1', 'audioIn');
            connectPatch('vca1', 'audioOut', 'out1', 'audioIn');
        }
        else if (name === 'dual-vco') {
            // DUAL VCO: due oscillatori con detune su VCO 2
            connectPatch('kbd1', 'pitchOut', 'vco1', 'cvPitch');
            connectPatch('kbd1', 'pitchOut', 'vco2', 'cvPitch');
            connectPatch('kbd1', 'gateOut', 'adsr1', 'gateIn');
            state.modules['vco2'].setControl('DETUNE', 8);
            connectPatch('vco1', 'audioOut', 'vcf1', 'audioIn');
            connectPatch('vco2', 'audioOut', 'vcf1', 'audioIn');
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
            // NOISE + DELAY: rumore filtrato passa-banda, percussivo, con eco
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
        // INIT = nessun cavo collegato
    }

    // Griglia di slot del rack: 7 colonne x 2 file (14 slot, 12 moduli)
    const SLOTS = { cols: 7, rows: 2, x0: 15, pitchX: 170, y0: 15, pitchY: 290 };

    function slotPosition(i) {
        return {
            x: SLOTS.x0 + (i % SLOTS.cols) * SLOTS.pitchX,
            y: SLOTS.y0 + Math.floor(i / SLOTS.cols) * SLOTS.pitchY
        };
    }

    // Slot il cui centro è più vicino al punto (cx, cy)
    function nearestSlot(cx, cy, panel) {
        let best = 0, bestD = Infinity;
        for (let i = 0; i < SLOTS.cols * SLOTS.rows; i++) {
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

    // Sposta un modulo nello slot indicato; se occupato, scambia i due moduli
    function moveToSlot(moduleId, target) {
        const from = state.slots.indexOf(moduleId);
        const other = state.slots[target];
        if (from === target) { applySlot(moduleId, from); return; }
        state.slots[target] = moduleId;
        state.slots[from] = other;
        applySlot(moduleId, target);
        if (other) applySlot(other, from);
    }

    function buildSynthRack() {
        const container = document.getElementById('modules-rack');
        container.innerHTML = '';

        // Due file: la prima segue il percorso del segnale audio, la seconda raccoglie controllo e modulazione
        const layout = ['vco1', 'vco2', 'noise1', 'vcf1', 'vca1', 'dly1', 'out1',
                        'kbd1', 'adsr1', 'adsr2', 'lfo1', 'att1', null, null];
        state.slots = layout.slice();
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

        Object.values(state.modules).forEach(m => {
            m.mergeJackRows();
            container.appendChild(m.element);
        });

        setupInteractionListeners();
    }

    // ==========================================================================
    // 8b. TUTORIAL INTEGRATO
    // ==========================================================================
    // Lezioni guidate: i passi "patch" si completano da soli quando i cavi richiesti sono collegati
    // (e quelli da togliere sono scollegati); "Collega per me" esegue il passo.
    // Le specifiche dei cavi sono [moduloUscita, jackUscita, moduloIngresso, jackIngresso].

    const C_PITCH_VCO1 = ['kbd1', 'pitchOut', 'vco1', 'cvPitch'];
    const C_VCO_OUT = ['vco1', 'audioOut', 'out1', 'audioIn'];
    const C_VCO_VCF = ['vco1', 'audioOut', 'vcf1', 'audioIn'];
    const C_VCF_OUT = ['vcf1', 'audioOut', 'out1', 'audioIn'];
    const C_VCF_VCA = ['vcf1', 'audioOut', 'vca1', 'audioIn'];
    const C_VCA_OUT = ['vca1', 'audioOut', 'out1', 'audioIn'];
    const C_GATE_ADSR1 = ['kbd1', 'gateOut', 'adsr1', 'gateIn'];
    const C_ENV_VCA = ['adsr1', 'envOut', 'vca1', 'cvIn'];

    const TUTORIAL_LESSONS = [
        {
            title: 'Concetti di base',
            summary: 'Cavi, tipi di segnale, catena tipica. Solo lettura.',
            reset: false,
            steps: [
                { title: 'Nessun cavo, nessun suono', text:
                    `<p>I moduli sono indipendenti: ognuno produce o elabora un segnale, ma lo passa a un altro solo se è collegato con un cavo. All'avvio, nel preset INIT, non c'è nessun cavo e il synth è muto.</p>
                     <p>Un cavo va da un'<b>uscita</b> a un <b>ingresso</b>: trascina da un jack all'altro (se parti dall'ingresso il cavo viene orientato da solo). <b>Doppio clic</b> su un cavo per eliminarlo.</p>` },
                { title: 'Tre tipi di segnale', text:
                    `<p>Il colore del cavo indica il tipo di segnale. Si possono collegare solo jack dello stesso tipo.</p>
                     <ul>
                       <li><b class="t-audio">Rosso, AUDIO</b>: il suono vero e proprio.</li>
                       <li><b class="t-cv">Giallo, CV</b> (control voltage): un valore che varia nel tempo e comanda un parametro, per esempio l'altezza, il cutoff del filtro o il volume.</li>
                       <li><b class="t-gate">Verde, GATE</b>: acceso finché un tasto è premuto, spento al rilascio.</li>
                     </ul>` },
                { title: 'La catena tipica', text:
                    `<p><b>VCO</b> (genera il suono) → <b>VCF</b> (ne cambia il timbro) → <b>VCA</b> (ne regola il volume) → <b>OUTPUT</b>.</p>
                     <p>KEYBOARD manda il <b>pitch</b> al VCO e il <b>gate</b> all'ADSR. L'ADSR produce un CV che sale e scende a ogni nota e, collegato al VCA, apre e chiude il suono.</p>
                     <p>Le lezioni successive costruiscono questa catena un pezzo alla volta.</p>` },
                { title: 'Aiuti visivi', text:
                    `<p>Durante il trascinamento di un cavo i jack compatibili si evidenziano in oro; un collegamento rifiutato fa lampeggiare il jack in rosso.</p>
                     <p>Nelle lezioni i jack da collegare pulsano in oro e i moduli da regolare sono evidenziati.</p>` }
            ]
        },
        {
            title: 'Primo suono',
            summary: 'Un VCO collegato all\'uscita.',
            base: [],
            steps: [
                { title: 'VCO → OUTPUT', focus: ['vco1', 'out1'], need: [C_VCO_OUT], text:
                    `<p>Il VCO 1 genera un'onda ma non è collegato a nulla. Collega <b>AUDIO OUT</b> del VCO 1 ad <b>AUDIO IN</b> di OUTPUT (cavo rosso).</p>`,
                  done: `<p>Il suono è continuo: il VCO oscilla sempre e nessun modulo lo interrompe. Questo è normale; viene risolto nella lezione 4.</p>` },
                { title: 'Timbro e livello', focus: ['vco1', 'out1'], text:
                    `<p>Cambia <b>WAVEFORM</b> (SAW, SQUARE, TRI, SINE) e <b>OCTAVE</b> del VCO 1. Con <b>VOLUME</b> di OUTPUT regoli il livello; il LED <b>SIGNAL</b> si accende quando c'è segnale.</p>` }
            ]
        },
        {
            title: 'Suonare con la tastiera',
            summary: 'Il CV di pitch.',
            base: [C_VCO_OUT],
            steps: [
                { title: 'Pitch CV', focus: ['kbd1', 'vco1'], need: [C_PITCH_VCO1], text:
                    `<p>Il VCO suona a un'altezza fissa finché non riceve un CV di pitch. Collega <b>PITCH CV</b> di KEYBOARD a <b>PITCH CV</b> del VCO 1 (cavo giallo).</p>` },
                { title: 'Prova le note', play: true, text:
                    `<p>Premi i tasti virtuali o quelli del computer (A W S E D F …). L'altezza segue la tastiera.</p>
                     <p>Il suono però non si interrompe quando rilasci il tasto: servono un gate e un inviluppo (lezione 4).</p>` },
                { title: 'Scala 1 V/ottava', focus: ['vco1'], text:
                    `<p>Il pitch usa la scala 1 V/ottava: un'unità di CV equivale a un'ottava, quindi ogni semitono vale 1/12. <b>DETUNE</b> sposta l'accordatura fino a ±50 cent; <b>OCTAVE</b> di ottave intere.</p>` }
            ]
        },
        {
            title: 'Il filtro',
            summary: 'Inserire il VCF nella catena.',
            base: [C_PITCH_VCO1, C_VCO_OUT],
            steps: [
                { title: 'VCO → VCF → OUTPUT', focus: ['vcf1'], need: [C_VCO_VCF, C_VCF_OUT], forbid: [C_VCO_OUT], text:
                    `<p>Inserisci il filtro tra VCO e OUTPUT: <b>VCO → VCF → OUTPUT</b>.</p>
                     <p>Il cavo diretto VCO → OUTPUT va <b>eliminato</b> (doppio clic sul cavo, evidenziato tratteggiato). Se resta, il segnale non filtrato continua a passare in parallelo e il filtro si sente poco.</p>` },
                { title: 'Cutoff e resonance', focus: ['vcf1'], text:
                    `<p><b>CUTOFF</b>: con TYPE = LOWPASS, le frequenze sopra questo valore vengono attenuate; abbassalo e il suono si scurisce. <b>RESONANCE</b> enfatizza la zona intorno al cutoff. Con <b>TYPE</b> puoi scegliere HIGHPASS o BANDPASS.</p>` }
            ]
        },
        {
            title: 'Inviluppo e VCA',
            summary: 'Far iniziare e finire il suono a ogni nota.',
            base: [C_PITCH_VCO1, C_VCO_VCF, C_VCF_OUT],
            steps: [
                { title: 'Inserire il VCA', focus: ['vca1'], need: [C_VCF_VCA, C_VCA_OUT], forbid: [C_VCF_OUT], text:
                    `<p>Inserisci il VCA tra VCF e OUTPUT ed elimina il cavo diretto VCF → OUTPUT.</p>`,
                  done: `<p>Ora il suono è sparito: il VCA ha <b>INITIAL GAIN</b> a 0 e resta chiuso finché non riceve un CV.</p>` },
                { title: 'Gate → ADSR → VCA', focus: ['adsr1', 'vca1'], need: [C_GATE_ADSR1, C_ENV_VCA], text:
                    `<p>Il <b class="t-gate">gate</b> segnala quando un tasto è premuto. L'ADSR lo trasforma in un <b class="t-cv">CV</b> che sale (ATTACK), scende (DECAY), resta a un livello (SUSTAIN) e torna a zero al rilascio (RELEASE).</p>
                     <p>Collega <b>GATE OUT</b> di KEYBOARD a <b>GATE IN</b> di ADSR 1, poi <b>ENV OUT</b> di ADSR 1 a <b>CV IN</b> del VCA.</p>` },
                { title: 'Suona', play: true, text:
                    `<p>Premi un tasto: il suono ha ora un inizio e una fine. Questo è il patch del preset BASIC SYNTH.</p>` },
                { title: 'Forma dell\'inviluppo', focus: ['adsr1'], text:
                    `<p>Prova <b>ATTACK</b> = 1 s (il suono entra piano) e <b>RELEASE</b> = 2 s (la coda dopo il rilascio). <b>SUSTAIN</b> è il livello mantenuto a tasto premuto; <b>DECAY</b> è il tempo per arrivarci dal picco.</p>` }
            ]
        },
        {
            title: 'LFO: vibrato e wah',
            summary: 'Modulare altezza e filtro con un oscillatore lento.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'Vibrato', focus: ['lfo1', 'vco1'], need: [['lfo1', 'out', 'vco1', 'cvMod']], text:
                    `<p>L'LFO è un oscillatore lento (<b>RATE</b> in Hz) usato come CV. Collega <b>LFO OUT</b> a <b>MOD CV</b> del VCO 1: l'altezza oscilla, cioè vibrato.</p>` },
                { title: 'Regolazione', focus: ['lfo1', 'vco1'], play: true, text:
                    `<p>Suona una nota. Un vibrato naturale sta intorno a <b>RATE</b> 5–6 Hz. L'ampiezza dipende da <b>AMOUNT</b> dell'LFO e da <b>MOD DEPTH (CENT)</b> del VCO.</p>` },
                { title: 'Wah sul filtro', focus: ['vcf1'], need: [['lfo1', 'out', 'vcf1', 'cvCutoff']], text:
                    `<p>Un'uscita può alimentare più ingressi. Collega <b>LFO OUT</b> anche a <b>CUTOFF CV</b> del VCF: il cutoff oscilla (effetto wah). Per un effetto evidente abbassa il <b>CUTOFF</b> del VCF.</p>` }
            ]
        },
        {
            title: 'Inviluppo sul filtro',
            summary: 'Un secondo ADSR e ATT/OFFSET sul cutoff.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'Gate al secondo ADSR', focus: ['adsr2'], need: [['kbd1', 'gateOut', 'adsr2', 'gateIn']], text:
                    `<p>Lo stesso gate può comandare più inviluppi. Collega <b>GATE OUT</b> di KEYBOARD anche a <b>GATE IN</b> di ADSR 2.</p>` },
                { title: 'ADSR 2 → ATT/OFFSET → CUTOFF', focus: ['att1', 'vcf1'],
                  need: [['adsr2', 'envOut', 'att1', 'inA'], ['att1', 'outA', 'vcf1', 'cvCutoff']], text:
                    `<p>Collega <b>ENV OUT</b> di ADSR 2 a <b>IN A</b> di ATT/OFFSET e <b>OUT A</b> a <b>CUTOFF CV</b> del VCF.</p>
                     <p>ATT/OFFSET scala un CV: <b>LEVEL A</b> ne regola l'ampiezza (anche negativa, per invertirlo), <b>OFFSET A</b> aggiunge un valore fisso. L'ingresso CUTOFF del VCF reagisce a 2 ottave per unità di CV.</p>` },
                { title: 'Regola', focus: ['vcf1', 'adsr2'], play: true, text:
                    `<p>Prova <b>CUTOFF</b> ≈ 280, <b>RESONANCE</b> ≈ 6; su ADSR 2: ATTACK 0.01, DECAY 0.35, SUSTAIN 0.15, RELEASE 0.3. A ogni nota il filtro si apre e poi si richiude. È il preset FILTER ENVELOPE.</p>` }
            ]
        },
        {
            title: 'Due oscillatori e delay',
            summary: 'Sommare sorgenti, aggiungere un effetto.',
            base: [C_PITCH_VCO1, C_GATE_ADSR1, C_VCO_VCF, C_ENV_VCA, C_VCF_VCA, C_VCA_OUT],
            steps: [
                { title: 'VCO 2', focus: ['vco2'], need: [['kbd1', 'pitchOut', 'vco2', 'cvPitch'], ['vco2', 'audioOut', 'vcf1', 'audioIn']], text:
                    `<p>Collega <b>PITCH CV</b> di KEYBOARD a <b>PITCH CV</b> del VCO 2 e <b>AUDIO OUT</b> del VCO 2 ad <b>AUDIO IN</b> del VCF. Più cavi sullo stesso ingresso si <b>sommano</b>.</p>
                     <p>Con <b>DETUNE</b> del VCO 2 a pochi cent il suono si ispessisce (preset DUAL VCO).</p>` },
                { title: 'Delay', focus: ['dly1'], need: [['vca1', 'audioOut', 'dly1', 'audioIn'], ['dly1', 'audioOut', 'out1', 'audioIn']], forbid: [C_VCA_OUT], text:
                    `<p>Un effetto si inserisce nella catena audio: <b>VCA → DELAY → OUTPUT</b>. Collega i due cavi ed elimina quello diretto VCA → OUTPUT.</p>
                     <p><b>TIME</b>: distanza tra le ripetizioni; <b>FEEDBACK</b>: quante ripetizioni; <b>MIX</b>: bilanciamento tra suono diretto e ritardato.</p>` },
                { title: 'Rumore', focus: ['noise1'], text:
                    `<p>NOISE è una sorgente audio senza altezza (bianco o rosa): al posto del VCO serve per percussioni e fruscii. Esempio completo: carica il preset <b>NOISE + DELAY</b> dal menu e segui i cavi.</p>` }
            ]
        },
        {
            title: 'Guida ai moduli',
            summary: 'Riferimento rapido. Solo lettura.',
            reset: false,
            steps: [
                { title: 'Sorgenti', text:
                    `<ul>
                       <li><b>VCO 1, VCO 2</b>: oscillatori (SAW, SQUARE, TRI, SINE). Ingressi: PITCH CV, MOD CV (vibrato).</li>
                       <li><b>NOISE</b>: rumore bianco o rosa.</li>
                       <li><b>KEYBOARD</b>: invia PITCH CV e GATE in base ai tasti.</li>
                     </ul>` },
                { title: 'Controllo', text:
                    `<ul>
                       <li><b>ADSR 1, ADSR 2</b>: da un gate producono un CV a inviluppo.</li>
                       <li><b>LFO</b>: CV periodico lento.</li>
                       <li><b>ATT/OFFSET</b>: due canali che scalano, invertono o spostano un CV.</li>
                     </ul>` },
                { title: 'Elaborazione e uscita', text:
                    `<ul>
                       <li><b>VCF</b>: filtro (LOWPASS, HIGHPASS, BANDPASS), con CUTOFF CV.</li>
                       <li><b>VCA</b>: volume = INITIAL GAIN + CV × CV AMOUNT, limitato tra 0 e 1.</li>
                       <li><b>DELAY</b>: eco con TIME, FEEDBACK e MIX.</li>
                       <li><b>OUTPUT</b>: VOLUME generale e LED SIGNAL.</li>
                     </ul>
                     <p>Le posizioni dei moduli sono scambiabili trascinandoli dalla barra del titolo.</p>` }
            ]
        },
        {
            title: 'Non si sente nulla',
            summary: 'Controlli da fare, nell\'ordine. Solo lettura.',
            reset: false,
            steps: [
                { title: 'Il percorso', text:
                    `<ol>
                       <li>Dal VCO (o NOISE) deve esserci una catena ininterrotta di cavi <b class="t-audio">rossi</b> fino ad <b>AUDIO IN di OUTPUT</b>.</li>
                       <li>Il LED <b>SIGNAL</b> di OUTPUT acceso indica che il segnale arriva; se è spento il problema è a monte.</li>
                       <li>Controlla <b>VOLUME</b> di OUTPUT e che il synth sia avviato (START SYNTH).</li>
                     </ol>` },
                { title: 'VCA e inviluppo', text:
                    `<ol start="4">
                       <li>Se c'è un VCA, deve ricevere un CV (ENV OUT dell'ADSR → CV IN) oppure avere <b>INITIAL GAIN</b> &gt; 0. Con entrambi a zero resta muto.</li>
                       <li>L'ADSR si attiva solo se riceve il <b class="t-gate">gate</b>: KEYBOARD GATE OUT → ADSR GATE IN.</li>
                       <li>Con SUSTAIN a 0 il suono si spegne subito dopo il decay.</li>
                     </ol>` },
                { title: 'Filtro e pitch', text:
                    `<ol start="7">
                       <li>Un <b>CUTOFF</b> molto basso (LOWPASS) o molto alto (HIGHPASS) lascia passare poco o niente.</li>
                       <li>Se le note non cambiano altezza manca PITCH CV da KEYBOARD al VCO.</li>
                       <li>Se due cavi arrivano allo stesso ingresso, si sommano: un cavo diretto dimenticato può mascherare un filtro o un VCA.</li>
                       <li>In caso di dubbio: preset <b>BASIC SYNTH</b> dal menu, poi modifica un pezzo alla volta.</li>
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
        TUT.body.innerHTML = html;
        tutorialApplyHints();
    }

    function tutorialMenuHtml() {
        const items = TUTORIAL_LESSONS.map((l, i) => {
            const locked = l.reset !== false && !state.isStarted;
            return `<button class="t-lesson${TUT.completed.has(i) ? ' t-completed' : ''}" data-act="lesson" data-i="${i}"${locked ? ' disabled' : ''}>
                        <span class="t-num">${TUT.completed.has(i) ? '✓' : i}</span>
                        <span><b>${l.title}</b><br><small>${l.summary}</small></span>
                    </button>`;
        }).join('');
        const warn = state.isStarted ? '' : '<p class="t-warn">Premi START SYNTH per usare le lezioni con i cavi.</p>';
        return `<p class="t-lead">Il synth è modulare: non produce suono finché i moduli non sono collegati con i cavi. Le lezioni costruiscono un patch un pezzo alla volta. I passi con i cavi si completano da soli quando il collegamento è corretto.</p>${warn}<div class="t-lessons">${items}</div>`;
    }

    function tutorialIntroHtml() {
        const l = TUTORIAL_LESSONS[TUT.lesson];
        const warn = l.reset === false ? '' :
            '<p class="t-warn">Avviando la lezione il patch attuale viene sostituito e le manopole tornano ai valori iniziali.</p>';
        return `<div class="t-crumb"><a data-act="menu">← Lezioni</a></div>
                <h3>${l.title}</h3><p>${l.summary}</p>${warn}
                <div class="t-nav"><button class="btn btn-primary btn-small" data-act="begin">${l.reset === false ? 'Leggi' : 'Inizia'}</button></div>`;
    }

    function tutorialStepHtml() {
        const l = TUTORIAL_LESSONS[TUT.lesson];
        const step = l.steps[TUT.step];
        const done = tutorialStepDone(step);
        const last = TUT.step === l.steps.length - 1;
        let reqs = '';
        if (step.need) reqs += step.need.map(c => `<li class="${tutorialHasPatch(c) ? 'ok' : 'todo'}">${tutorialHasPatch(c) ? '✓' : '○'} ${tutorialCableName(c)}</li>`).join('');
        if (step.forbid) reqs += step.forbid.map(c => `<li class="${tutorialHasPatch(c) ? 'todo' : 'ok'}">${tutorialHasPatch(c) ? '○ eliminare:' : '✓ eliminato:'} ${tutorialCableName(c)}</li>`).join('');
        if (step.play) reqs += `<li class="${TUT.noteSeen ? 'ok' : 'todo'}">${TUT.noteSeen ? '✓' : '○'} suona una nota</li>`;
        const status = done && (step.need || step.forbid || step.play) ? `<div class="t-done">✓ Passo completato</div>${step.done || ''}` : '';
        const canSolve = (step.need || step.forbid) && !done;
        return `<div class="t-crumb"><a data-act="menu">← Lezioni</a><span>${TUT.lesson}. ${l.title} · ${TUT.step + 1}/${l.steps.length}</span></div>
                <h3>${step.title}</h3>
                <div class="t-text">${step.text}</div>
                ${reqs ? `<ul class="t-reqs">${reqs}</ul>` : ''}
                ${status}
                <div class="t-nav">
                    <button class="btn btn-small" data-act="prev"${TUT.step === 0 ? ' disabled' : ''}>Indietro</button>
                    ${canSolve ? '<button class="btn btn-small" data-act="solve">Collega per me</button>' : ''}
                    <button class="btn btn-small${done ? ' btn-primary' : ''}" data-act="next">${last ? 'Termina' : 'Avanti'}</button>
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
            // spazio a lato dello chassis: affiancato
            el.style.left = `${Math.round(chassis.right + 12)}px`;
            el.style.top = `${Math.max(10, Math.round(chassis.top))}px`;
        } else {
            // sovrapposto in basso a destra, ancorato al bordo inferiore: cresce verso l'alto
            // e lascia libera il più possibile l'area dei moduli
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
            <button class="t-icon" data-act="min" title="Riduci">–</button>
            <button class="t-icon" data-act="close" title="Chiudi">×</button></div>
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

        // Il pannello si sposta trascinando l'intestazione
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
    // 9. STARTUP & CONTROLS BINDING
    // ==========================================================================

    const btnStart = document.getElementById('btn-start');
    const btnReset = document.getElementById('btn-reset');
    const presetSelect = document.getElementById('preset-select');

    btnStart.addEventListener('click', () => {
        initAudioContext();
        state.isStarted = true;

        // Inizializza Moduli Audio
        buildSynthRack();
        initKeyboard();

        // Carica Preset di Default (BASIC SYNTH)
        loadPreset('basic');

        // UI Updates
        btnStart.disabled = true;
        btnStart.innerText = 'SYNTH ACTIVE';
        btnStart.classList.remove('pulse');
        btnReset.disabled = false;
        presetSelect.disabled = false;
        tutorialRefresh();
    });

    btnReset.addEventListener('click', () => {
        if (!state.isStarted) return;
        clearAllPatches();
        loadPreset('basic');
        presetSelect.value = 'basic';
    });

    presetSelect.addEventListener('change', (e) => {
        if (!state.isStarted) return;
        loadPreset(e.target.value);
    });

    setupTutorial();

    // Redraw cavi su Window Resize
    window.addEventListener('resize', () => {
        if (state.isStarted) renderCables();
    });
});
