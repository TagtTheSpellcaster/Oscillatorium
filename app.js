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

    // Redraw cavi su Window Resize
    window.addEventListener('resize', () => {
        if (state.isStarted) renderCables();
    });
});
