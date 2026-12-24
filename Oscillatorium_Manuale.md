# Oscillatorium

## Manuale d'uso e guida alle funzionalità

**Versione documentata:** stato descritto nella conversazione fino a
Oscillatorium 1.21 (24 dicembre 2026)\
**Lingua dell'interfaccia:** inglese\
**Licenza dichiarata nel progetto:** GNU GPL v3\
**Autore indicato:** Officina degli Enigmi -- Copyright © 2026 by
Alessandro Valli

------------------------------------------------------------------------

## 1. Panoramica

Oscillatorium è un sintetizzatore sottrattivo modulare monofonico,
realizzato in JavaScript con Web Audio. L'interfaccia riproduce un rack
di moduli collegati da cavi virtuali: il suono e i segnali di controllo
passano da un'uscita a un ingresso, come in un sistema modulare.

Il progetto ha soprattutto una finalità didattica e sperimentale: rende
visibile il percorso del segnale e permette di capire perché un
sintetizzatore modulare richieda collegamenti tra oscillatori, filtri,
amplificatori, inviluppi e sorgenti di modulazione. È anche utilizzabile
per produrre linee monofoniche, bassi, lead, sequenze e texture.

### Caratteristiche principali

-   Sintesi sottrattiva con oscillatori, mixer, filtro, amplificatore e
    inviluppi.
-   Patching visuale tramite cavi trascinabili.
-   Ingressi e uscite distinti per audio, CV di pitch, CV di modulazione
    e gate.
-   Due oscillatori audio principali, più un terzo oscillatore
    utilizzabile anche in gamma bassa come sorgente ciclica di
    modulazione.
-   Filtro ladder risonante a 24 dB/ottava.
-   Due generatori ADSR, LFO, rumore bianco/rosa, attenuatore/offset e
    delay.
-   Mixer, arpeggiatore e sequencer a 16 passi.
-   Tastiera virtuale, tastiera del computer e ingresso MIDI.
-   Pitch wheel, modulation wheel, portamento e priorità delle note
    selezionabile.
-   Salvataggio automatico locale e importazione/esportazione dei patch
    JSON.
-   Tutorial integrato con lezioni progressive e glossario contestuale.
-   Interfaccia adattiva per layout larghi e alti, con supporto touch e
    installazione PWA.

**Polifonia:** il motore è monofonico. Una sola altezza controlla la
voce alla volta. Più oscillatori possono però suonare insieme, e il
mixer può sommarli: questo non equivale a una polifonia a più voci
indipendenti.

------------------------------------------------------------------------

## 2. Concetti fondamentali

### 2.1 Catena audio

Una patch sottrattiva di base segue questo percorso:

``` text
KEYBOARD / ARPEGGIATOR / SEQUENCER
              │ PITCH CV + GATE
              ▼
             VCO
              │ AUDIO
              ▼
            MIXER
              │ AUDIO
              ▼
             VCF
              │ AUDIO
              ▼
             VCA
              │ AUDIO
              ▼
            OUTPUT
```

-   **VCO -- Voltage-Controlled Oscillator:** genera il segnale
    periodico, cioè la materia sonora iniziale.
-   **MIXER:** somma le sorgenti audio e ne regola i livelli.
-   **VCF -- Voltage-Controlled Filter:** attenua parti dello spettro.
    Il cutoff determina la zona di frequenze lasciata passare; la
    resonance enfatizza la zona attorno al cutoff.
-   **VCA -- Voltage-Controlled Amplifier:** controlla il livello del
    segnale.
-   **OUTPUT:** porta il segnale alla destinazione audio del browser.

La sintesi è detta sottrattiva perché il filtro rimuove o attenua
armoniche presenti nel segnale generato dagli oscillatori.

### 2.2 Audio, CV e gate

I cavi non trasportano tutti lo stesso tipo di informazione.

  -----------------------------------------------------------------------
  Tipo                    Funzione                Esempi
  ----------------------- ----------------------- -----------------------
  AUDIO                   Trasporta il suono      VCO AUDIO OUT, NOISE
                                                  OUT, MIXER OUT

  CV                      Trasporta un valore di  PITCH CV, MOD CV,
                          controllo               CUTOFF CV, PWM CV

  GATE                    Indica l'inizio e la    KEYBOARD GATE, ADSR
                          durata di una           GATE IN
                          nota/inviluppo          
  -----------------------------------------------------------------------

Un collegamento è accettato solo se i tipi di jack sono compatibili. Il
gate è una logica di controllo, non un segnale audio.

### 2.3 Pitch CV: 1 V/ottava

Il controllo dell'intonazione segue il principio 1 V/ottava,
rappresentato internamente in cent: un'unità CV corrisponde a 1200 cent,
cioè un'ottava. Il PITCH CV della tastiera, dell'arpeggiatore o del
sequencer controlla quindi la frequenza del VCO in modo proporzionale
all'altezza della nota.

Il VCO dispone anche di un ingresso **MOD CV** separato, con profondità
espressa in cent, per evitare che una modulazione leggera come il
vibrato debba usare la sensibilità molto ampia del pitch standard.

### 2.4 Gate e inviluppo

Quando viene premuta una nota, la sorgente di tastiera invia un gate.
L'ADSR usa il gate per avviare l'inviluppo:

1.  **Attack:** salita dal livello iniziale al massimo.
2.  **Decay:** discesa dal massimo al livello di sustain.
3.  **Sustain:** livello mantenuto finché il gate resta attivo.
4.  **Release:** discesa dopo il rilascio del gate.

Un ADSR può controllare il VCA per dare forma al volume; un secondo ADSR
può controllare il cutoff del filtro o un'altra destinazione CV.

------------------------------------------------------------------------

## 3. Interfaccia generale

### 3.1 Rack e moduli

I moduli sono disposti in slot. Possono essere riordinati trascinando la
**barra del titolo**, non il corpo del pannello.

-   Trascina un modulo su uno slot libero per spostarlo.
-   Trascinalo su uno slot occupato per scambiare i due moduli.
-   Un riquadro tratteggiato evidenzia lo slot di destinazione.
-   I cavi seguono i moduli quando questi cambiano posizione.
-   Il SEQUENCER è un modulo largo con posizione riservata: non è
    liberamente spostabile come gli altri.

L'ordine e la disposizione possono essere salvati nel patch. Il layout
visibile dipende anche dall'orientamento e dalle dimensioni della
finestra.

### 3.2 Manopole e selettori

-   Trascina una manopola per modificarne il valore.
-   Il doppio clic su una manopola la riporta al valore iniziale.
-   Le manopole supportano una regolazione fine con Shift, dove previsto
    dall'interazione.
-   I selettori a scelta singola sono presentati come pulsanti; il
    valore attivo è evidenziato.
-   Il menu dei preset e le selezioni MIDI restano menu a discesa.

### 3.3 Cavi

-   Trascina da un jack di uscita a un jack di ingresso.
-   È possibile iniziare il collegamento anche da un ingresso: l'app
    risolve automaticamente la direzione corretta.
-   Un'uscita può alimentare più destinazioni (fan-out).
-   È possibile collegare un cavo a un ingresso che ha già un
    collegamento; il comportamento dipende dalla gestione degli ingressi
    del modulo.
-   Durante il trascinamento i jack compatibili sono evidenziati in oro;
    un jack incompatibile dà un feedback rosso.
-   I cavi non intercettano più il puntatore sopra manopole e selettori.
-   Il doppio clic sul percorso di un cavo lo elimina. Se il cavo passa
    sopra un controllo, occorre fare doppio clic in un tratto libero del
    cavo.
-   Per spostare un collegamento esistente, elimina il cavo e ricrealo:
    non è previsto il trascinamento di una singola estremità.

Il sistema supporta anche il touch. La precisione e il comportamento dei
gesti vanno comunque valutati sul dispositivo reale; il trascinamento
dei cavi è il metodo documentato.

### 3.4 Pulsanti principali

  -----------------------------------------------------------------------
  Controllo                           Funzione
  ----------------------------------- -----------------------------------
  START SYNTH                         Avvia il motore audio dopo
                                      l'interazione richiesta dal
                                      browser.

  TUTORIAL                            Apre il pannello delle lezioni
                                      guidate.

  MUTE / UNMUTE                       Silenzia o riattiva l'uscita senza
                                      modificare la patch.

  SAVE                                Esporta il patch corrente in un
                                      file JSON.

  LOAD                                Importa un patch JSON.

  RESET PATCH                         Ripristina la patch di base BASIC
                                      SYNTH.

  FULL                                Attiva o disattiva lo schermo
                                      intero, se il browser lo consente.

  ENABLE MIDI                         Richiede al browser l'accesso ai
                                      dispositivi MIDI.
  -----------------------------------------------------------------------

Il pulsante MUTE è disponibile anche nell'intestazione del tutorial e in
alcuni passaggi delle lezioni. Le diverse istanze sono sincronizzate.

------------------------------------------------------------------------

## 4. Moduli

I moduli elencati di seguito sono quelli documentati nel corso dello
sviluppo. I nomi dei jack sono riportati in inglese perché corrispondono
alle etichette dell'interfaccia.

### 4.1 VCO 1 e VCO 2

I due oscillatori principali generano il segnale audio.

**Controlli e funzioni documentate** - **OCTAVE:** trasposizione della
frequenza su un intervallo selezionabile da −2 a +2. - **DETUNE:**
scostamento fine dell'intonazione; è utile per creare battimenti e
ispessire il suono. - **MOD DEPTH (CENT):** profondità dell'ingresso MOD
CV, regolata in cent. Il valore predefinito documentato è 30 cent, con
intervallo 0--200. - **PULSE W:** larghezza dell'impulso, da 0,05 a
0,95; 0,5 corrisponde alla forma quadra. - **PWM CV:** ingresso di
modulazione della larghezza dell'impulso.

**Ingressi/uscite** - **PITCH CV:** controllo dell'intonazione secondo
la scala 1 V/ottava. - **MOD CV:** modulazione fine dell'intonazione,
adatta al vibrato o a un inviluppo di pitch. - **PWM CV:** modulazione
della larghezza dell'impulso. - **AUDIO OUT:** uscita audio.

Le forme d'onda disponibili comprendono le forme classiche
dell'oscillatore e la forma a impulso. È possibile combinare più forme
d'onda contemporaneamente: il risultato viene poi inviato al mixer o
direttamente a un ingresso audio compatibile.

**Sync:** è disponibile la sincronizzazione tra oscillatori. Il
comportamento di sync dipende dal rapporto tra oscillatore master e
oscillatore sincronizzato; è una tecnica per ottenere timbri più ricchi
e aggressivi.

### 4.2 VCO 3

Il terzo oscillatore è pensato anche come sorgente di modulazione
ciclica.

Dispone dei controlli comuni del VCO e di due funzioni specifiche:

-   **RANGE AUDIO / LOW:** in modalità LOW la frequenza scende di sei
    ottave rispetto alla gamma audio.
-   Con OCTAVE 0 la frequenza LOW è circa 4,1 Hz; con OCTAVE da −2 a +2
    il campo documentato è circa 1--16 Hz.
-   In LOW la scala del DETUNE viene moltiplicata per 12, arrivando a
    ±600 cent.
-   **CV OUT:** uscita del segnale oscillatore utilizzabile come CV. Ha
    ampiezza indicativa di circa ±0,8 e non dispone di un attenuatore
    interno; per ridurla si può usare ATT/OFFSET.

Il jack **AUDIO OUT** resta un'uscita audio. **CV OUT** è invece
compatibile con ingressi CV, non con ingressi audio.

Il preset **OSC 3 AS LFO** mostra un uso tipico: VCO 3 in LOW collegato
al MOD CV del VCO 1.

### 4.3 NOISE

Generatore di rumore con due tipi selezionabili:

-   **WHITE:** rumore bianco, con energia distribuita uniformemente per
    frequenza.
-   **PINK:** rumore rosa, con energia che diminuisce all'aumentare
    della frequenza.

Controllo: - **LEVEL:** livello di uscita.

Uscita: - **NOISE OUT:** segnale audio.

Il rumore può essere usato come sorgente sonora per effetti percussivi,
soffi e texture, oppure inviato al filtro per modellarne lo spettro.

### 4.4 MIXER

Somma le sorgenti audio prima del filtro o di un'altra destinazione
audio.

Il mixer permette di dosare separatamente i segnali collegati ai suoi
ingressi. I livelli individuali consentono di bilanciare i due VCO e il
rumore prima della filtrazione. L'uscita del mixer va collegata a un
ingresso audio, normalmente al VCF.

La documentazione della conversazione segnala cinque jack ravvicinati
sul pannello: in quella versione le etichette sono leggibili ma lo
spazio è ridotto.

### 4.5 VCF -- Voltage-Controlled Filter

Filtro passa-basso ladder, con pendenza nominale di 24 dB/ottava. La
risonanza enfatizza la zona intorno alla frequenza di cutoff; a valori
elevati può produrre auto-oscillazione.

**Controlli e ingressi** - **CUTOFF:** frequenza di taglio, con scala
logaritmica. Il campo documentato è 20--12.000 Hz. - **RESONANCE:**
quantità di risonanza. - **CUTOFF CV:** ingresso CV per modulare il
cutoff. - **KEY CV:** ingresso dedicato al key tracking. - **KEY
TRACK:** quantità di inseguimento della tastiera, da 0 a 1.

Con KEY TRACK a 1, il cutoff aumenta di un'ottava per ogni ottava di
aumento della nota. A 0 il tracking è disattivato; valori intermedi
producono un inseguimento proporzionale.

Il preset **FILTER ENVELOPE** usa un inviluppo dedicato per muovere il
cutoff. Un LFO su CUTOFF CV può produrre un effetto wah.

### 4.6 VCA -- Voltage-Controlled Amplifier

Controlla il volume della voce.

Il livello effettivo è limitato tra 0 e 1: un CV negativo non produce
guadagno negativo e quindi non inverte la fase. Con un LFO bipolare
applicato al CV e un guadagno iniziale intermedio si ottiene un tremolo.

Il VCA viene normalmente controllato da un ADSR: - ADSR OUT → VCA CV. -
VCA AUDIO OUT → OUTPUT AUDIO IN.

Il comportamento è quello di un amplificatore controllato da un segnale
di controllo, non di un semplice controllo di volume statico.

### 4.7 ADSR 1 e ADSR 2

Due generatori di inviluppo indipendenti.

**Parametri** - **ATTACK:** tempo di salita. - **DECAY:** tempo di
discesa dal picco al sustain. - **SUSTAIN:** livello mantenuto durante
il gate. - **RELEASE:** tempo di discesa dopo il gate-off. - **CURVE:**
forma dell'inviluppo, selezionabile tra **LIN** (lineare) ed **EXP**
(esponenziale).

Le curve esponenziali riproducono meglio l'andamento tipico dei circuiti
RC analogici. Il ritrigger a metà di una fase riparte dal livello
corrente senza un salto improvviso.

**Ingressi/uscite** - **GATE IN:** riceve il gate da KEYBOARD,
ARPEGGIATOR o SEQUENCER. - **ENV OUT:** inviluppo CV.

Uso tipico: - ADSR 1 → VCA CV per l'inviluppo del volume. - ADSR 2 →
ATT/OFFSET → VCF CUTOFF CV per un inviluppo del filtro separato.

### 4.8 LFO

Oscillatore a bassa frequenza per modulazioni periodiche.

**Controlli documentati** - **RATE:** velocità della modulazione. -
**AMOUNT:** profondità del segnale. - Selettore della forma d'onda.

**Ingressi/uscite** - **AMOUNT CV:** CV aggiuntivo che si somma al
controllo AMOUNT. - **LFO OUT:** uscita di modulazione.

Usi tipici: - LFO OUT → VCO MOD CV: vibrato. - LFO OUT → VCF CUTOFF CV:
wah o movimento periodico del filtro. - LFO OUT → VCA CV: tremolo. - LFO
OUT → VCO PWM CV: modulazione della larghezza dell'impulso.

Per il vibrato è preferibile usare MOD CV del VCO, che ha una profondità
calibrata in cent. Il preset VIBRATO usa una velocità di 5,5 Hz; la
profondità predefinita del MOD CV è 30 cent.

### 4.9 ATT/OFFSET

Modulo di elaborazione CV con due canali indipendenti, A e B.

Ogni canale dispone di: - **LEVEL:** attenua, amplifica entro il proprio
intervallo o inverte il CV; intervallo documentato da −1 a +1. -
**OFFSET:** aggiunge un valore costante; intervallo documentato da −1 a
+1.

L'attenuatore permette di adattare la profondità di una modulazione alla
destinazione. L'offset permette di spostare il valore di controllo o di
produrre un CV costante anche senza una sorgente variabile.

Esempio: ADSR 2 → canale A di ATT/OFFSET → VCF CUTOFF CV.

### 4.10 DELAY

Effetto di ritardo con feedback.

**Controlli** - **TIME:** ritardo da 10 a 1000 ms. - **FEEDBACK:**
quantità di segnale reinviata al ritardo, fino a 0,95. - **MIX:**
bilanciamento tra segnale diretto ed effetto.

Nel percorso di feedback è presente un filtro passa-basso a 4 kHz: le
ripetizioni diventano progressivamente più scure. Il feedback elevato
può produrre code molto lunghe; partire da valori bassi è più
controllabile.

Il delay è un effetto audio, non un generatore di note o un modulo CV.

### 4.11 KEYBOARD

È la sorgente di note e gate. Riceve input da: - tastiera virtuale sullo
schermo; - tastiera del computer; - tastiera MIDI esterna, dopo ENABLE
MIDI.

**Uscite** - **PITCH CV:** intonazione della nota. - **GATE OUT:** gate
associato alla pressione e al rilascio dei tasti. - **MOD CV:** valore
della modulation wheel.

**Controlli** - **NOTE PRIORITY:** LAST, LOW o HIGH. - **MOD WHEEL:**
valore della rotella di modulazione. - Controlli di ottava della
tastiera: **− OCT / + OCT**.

#### Priorità delle note

-   **LAST:** suona l'ultima nota premuta. È il valore predefinito.
-   **LOW:** suona la nota più bassa tra quelle tenute.
-   **HIGH:** suona la nota più alta tra quelle tenute.

Con LOW o HIGH, una nota che non prevale sulle note già premute non
modifica il pitch e non ritriggera l'inviluppo. Quando viene rilasciata
la nota vincente, il pitch passa alla nota che ora prevale senza un
nuovo gate: è un passaggio in legato.

La priorità vale per tastiera del computer, tastiera a schermo, touch e
MIDI. L'arpeggiatore considera invece l'insieme dei tasti premuti.

#### Glissando sulla tastiera a schermo

È possibile trascinare il dito o il mouse, tenendo premuto, da un tasto
all'altro. Il nuovo tasto viene attivato prima che il precedente venga
rilasciato; per questo la priorità selezionata determina quando viene
generato un nuovo gate e quando il passaggio avviene in legato.

Con PORTAMENTO attivo, i passaggi in legato vengono raccordati da uno
scivolamento continuo dell'intonazione.

### 4.12 ARPEGGIATOR

L'arpeggiatore legge i tasti premuti sulla tastiera virtuale, sul
computer o via MIDI e genera una sequenza monofonica. Non richiede un
cavo in ingresso dalla KEYBOARD: legge direttamente le note attive.

**Uscite** - **PITCH CV** - **GATE OUT**

Queste uscite vanno collegate al VCO e all'ADSR al posto delle uscite
KEYBOARD.

**Controlli** - **PATTERN:** UP, DOWN, UP/DOWN, PLAYED. - **RATE:**
suddivisione ritmica 1/4, 1/8 o 1/16. - **HOLD:** mantiene le note
nell'arpeggio anche dopo il rilascio dei tasti. - **TEMPO:** 40--240
BPM. - **OCTAVES:** estensione su 1--3 ottave. - **GATE LEN:** durata
del gate rispetto al passo.

Con HOLD attivo, l'arpeggio continua dopo aver rilasciato i tasti. Per
fermarlo, disattivare HOLD e rilasciare tutte le note. MUTE silenzia
l'uscita ma non ferma il generatore.

Preset associato: **ARPEGGIO**.

### 4.13 SEQUENCER

Sequencer monofonico a 16 passi, indipendente dall'arpeggiatore. È
collocato in uno slot riservato ed è più largo degli altri moduli.

**Controlli globali** - **RUN / STOP:** avvia o arresta la sequenza. -
**TEMPO:** velocità della sequenza. - **RATE:** suddivisione del
passo. - **GATE LEN:** durata del gate. - **STEPS:** numero di passi
utilizzati. - **KEY TRANSPOSE:** abilita la trasposizione della sequenza
tramite tastiera.

**Programmazione dei passi** - Ogni passo contiene una nota
nell'intervallo C3--C6 e un gate on/off. - La barra verticale del passo
si trascina per cambiare l'altezza. - La linea sottile indica C4. -
Doppio clic sulla barra: riporta il passo a C4. - Rotella e frecce:
cambiano la nota di un semitono. - Con Shift, la variazione è di
un'ottava. - La spia rossa indica se il gate del passo è attivo. Spia
spenta = pausa. - Il passo in riproduzione è evidenziato da un bordo
bianco.

**Trasposizione** Con KEY TRANSPOSE attivo (default), l'ultimo tasto
premuto trasponde l'intera sequenza. C4 equivale a nessuna
trasposizione. La trasposizione resta attiva dopo il rilascio del tasto;
OFF la disabilita.

RUN parte sempre dal primo passo. Il sequencer è fermo all'avvio e dopo
il caricamento di un patch. Note e gate di tutti i passi sono inclusi
nel salvataggio del patch.

Preset associato: **SEQUENCE**.

### 4.14 OUTPUT

Modulo di uscita audio. Riceve il segnale finale, normalmente dal VCA, e
lo invia all'uscita audio del browser.

Il LED **SIGNAL** indica la presenza di segnale sul percorso verso
OUTPUT. È misurato dopo il controllo di volume del modulo; con volume a
zero resta spento. Il MUTE generale è uno stadio separato: silenzia
l'uscita senza modificare la patch.

------------------------------------------------------------------------

## 5. Tastiera e controlli performativi

### 5.1 Tastiera virtuale

La tastiera è monofonica e si suona con mouse o touch. La disposizione
dei tasti neri è centrata sui confini tra i tasti bianchi; tra E--F e
B--C non esistono tasti neri.

La lunghezza cambia con il layout: - nel layout alto: 24 tasti, due
ottave; - nel layout largo: 36 tasti, tre ottave.

Quando si cambia orientamento e la tastiera viene ricostruita, le note
tenute con mouse o dito vengono rilasciate.

### 5.2 Tastiera del computer

La mappatura usa i codici fisici dei tasti, non il carattere prodotto
dal layout. Questo evita differenze tra layout nazionali. La mappa copre
18 note; i tasti sono ignorati quando il focus è su input, textarea o
select, e con Ctrl, Meta o Alt.

La tastiera del computer e quella virtuale alimentano lo stesso modulo
KEYBOARD.

### 5.3 Pitch wheel

La pitch wheel si trova a sinistra della tastiera, in una zona grafica
simile al pannello in legno di uno strumento hardware.

-   Si trascina verticalmente.
-   Torna automaticamente al centro al rilascio.
-   Intervallo: ±2 semitoni.
-   Riceve anche il pitch bend MIDI.
-   Il bend agisce anche sulle note suonate attraverso l'arpeggiatore.

### 5.4 Modulation wheel

La modulation wheel si trova accanto alla pitch wheel. È rappresentata
come una rotella vista dall'alto, con zigrinature più rade al centro e
più fitte alle estremità.

-   Si trascina per modificare il valore.
-   Può essere controllata anche con la rotella del mouse o con le
    frecce dopo averla raggiunta con Tab.
-   Rimane nella posizione impostata.
-   Doppio clic: ritorna a zero.
-   È sincronizzata con il controllo MOD WHEEL del modulo KEYBOARD e con
    il messaggio MIDI CC 1.
-   La posizione viene salvata nell'autosave e nel patch.

Il suo valore esce da KEYBOARD tramite **MOD CV**. Per controllare il
vibrato: 1. LFO OUT → VCO MOD CV. 2. KEYBOARD MOD CV → LFO AMOUNT CV. 3.
Impostare AMOUNT dell'LFO a zero e RATE intorno a 5 Hz. 4. La modulation
wheel controlla la profondità del vibrato.

Per controllare il filtro: - KEYBOARD MOD CV → VCF CUTOFF CV. - A valore
massimo la modulazione può aumentare il cutoff di circa due ottave.

### 5.5 Portamento

Il portamento raccorda i cambi di intonazione con una transizione
continua. È particolarmente evidente nei passaggi in legato. Il
comportamento documentato è una rampa a tempo fisso; non è una
simulazione circuitale completa del portamento di uno specifico modello
hardware.

------------------------------------------------------------------------

## 6. Preset

I preset forniscono configurazioni iniziali di cavi e parametri. Quando
si cambia preset, le manopole e i selettori vengono riportati ai valori
definiti dal preset; le posizioni dei moduli non vengono necessariamente
ripristinate.

I preset documentati nella conversazione comprendono:

  -----------------------------------------------------------------------
  Preset                              Scopo
  ----------------------------------- -----------------------------------
  BASIC SYNTH                         Patch di base per ottenere il primo
                                      suono sottrattivo.

  INIT                                Ripristina i controlli ai valori
                                      iniziali e azzera il patch.

  VIBRATO                             LFO collegato al MOD CV del VCO;
                                      velocità impostata a 5,5 Hz.

  DUAL VCO                            Usa due oscillatori, con detune di
                                      8 cent sul secondo.

  FILTER ENVELOPE                     Usa ADSR 2, ATT/OFFSET e cutoff per
                                      un inviluppo indipendente del
                                      filtro.

  NOISE + DELAY                       Rumore filtrato con andamento
                                      percussivo ed eco.

  ARPEGGIO                            Configurazione per l'arpeggiatore,
                                      con HOLD attivo.

  SEQUENCE                            Sequenza di basso a 118 BPM con due
                                      pause; avviare con RUN.

  PWM LEAD                            Impulso modulato da LFO a 0,6 Hz,
                                      key tracking del filtro e inviluppo
                                      sul filtro.

  OSC 3 AS LFO                        VCO 3 in LOW usato come sorgente
                                      ciclica di modulazione per VCO 1.
  -----------------------------------------------------------------------

L'elenco può dipendere dalla build effettivamente installata. Se un
preset non compare nel menu, la documentazione della conversazione non
garantisce che sia presente nella copia locale.

------------------------------------------------------------------------

## 7. Creare una patch: procedure pratiche

### 7.1 Primo suono

1.  Premere START SYNTH.
2.  Selezionare BASIC SYNTH, se non è già attivo.
3.  Verificare che il percorso audio sia collegato.
4.  Premere un tasto sulla tastiera virtuale o del computer.
5.  Regolare il livello e il filtro per trovare un timbro udibile.

Il tutorial integrato guida questa procedura e può eseguire i
collegamenti al posto dell'utente.

### 7.2 Suono filtrato con inviluppo del volume

1.  Collegare KEYBOARD PITCH CV → VCO 1 PITCH CV.
2.  Collegare KEYBOARD GATE OUT → ADSR 1 GATE IN.
3.  Collegare VCO 1 AUDIO OUT → MIXER.
4.  Collegare MIXER OUT → VCF AUDIO IN.
5.  Collegare VCF AUDIO OUT → VCA AUDIO IN.
6.  Collegare ADSR 1 ENV OUT → VCA CV.
7.  Collegare VCA AUDIO OUT → OUTPUT AUDIO IN.

Premere un tasto: il pitch segue la tastiera e il volume segue
l'inviluppo.

### 7.3 Vibrato

1.  Collegare LFO OUT → VCO 1 MOD CV.
2.  Regolare MOD DEPTH sul VCO per stabilire l'ampiezza in cent.
3.  Regolare RATE dell'LFO; un valore intorno a 5--6 Hz è adatto a un
    vibrato.
4.  Regolare AMOUNT dell'LFO per la profondità.

Per il vibrato controllato dalla modulation wheel, collegare anche
KEYBOARD MOD CV → LFO AMOUNT CV.

### 7.4 Movimento del filtro

1.  Collegare LFO OUT → VCF CUTOFF CV.
2.  Regolare RATE per la velocità del movimento.
3.  Regolare AMOUNT per la profondità.
4.  Regolare CUTOFF e RESONANCE del VCF.

In alternativa, usare ADSR 2 per un movimento del cutoff sincronizzato
con ogni nota.

### 7.5 Due oscillatori

1.  Collegare il PITCH CV della tastiera a entrambi i VCO.
2.  Collegare le uscite audio dei due VCO al MIXER.
3.  Regolare DETUNE del secondo oscillatore.
4.  Collegare MIXER OUT al VCF.

Una piccola differenza di intonazione genera battimenti; differenze
maggiori producono intervalli.

### 7.6 Rumore e delay

1.  Collegare NOISE OUT → VCF AUDIO IN o a un ingresso del MIXER.
2.  Regolare il tipo di rumore e LEVEL.
3.  Collegare l'uscita del percorso audio al DELAY secondo il patch
    desiderato.
4.  Regolare TIME, FEEDBACK e MIX partendo da valori moderati.

### 7.7 Arpeggio

1.  Premere START SYNTH.
2.  Selezionare il preset ARPEGGIO oppure predisporre i collegamenti.
3.  Collegare ARPEGGIATOR PITCH CV → VCO PITCH CV.
4.  Collegare ARPEGGIATOR GATE OUT → ADSR GATE IN.
5.  Impostare PATTERN, RATE, TEMPO, OCTAVES e GATE LEN.
6.  Premere uno o più tasti.
7.  Se si vuole che l'arpeggio continui dopo aver lasciato i tasti,
    attivare HOLD.

Per fermarlo: disattivare HOLD e rilasciare tutte le note. Per
silenziare temporaneamente senza fermarlo, usare MUTE.

### 7.8 Sequenza programmata

1.  Programmare le note sulle barre dei 16 passi.
2.  Attivare o disattivare il gate di ciascun passo con la relativa
    spia.
3.  Impostare TEMPO, RATE, GATE LEN e STEPS.
4.  Collegare SEQUENCER PITCH CV al VCO e GATE OUT all'ADSR.
5.  Premere RUN.

La sequenza riparte dal primo passo dopo STOP e riprende sempre dal
primo passo a ogni nuovo RUN.

------------------------------------------------------------------------

## 8. Patch: salvataggio, caricamento e autosave

### 8.1 SAVE

SAVE scarica un file JSON (nome storico documentato:
`organum-modulare-patch.json`). Il file contiene: - collegamenti tra i
jack; - valori delle manopole; - valori dei selettori; - posizioni dei
moduli; - stato dei passi del sequencer, comprese note e gate; -
parametri persistenti come la modulation wheel.

Il nome del file può conservare il vecchio identificatore interno anche
dopo il cambio del nome visibile in Oscillatorium.

### 8.2 LOAD

LOAD importa un file patch JSON.

-   I file malformati o non validi vengono rifiutati e la patch corrente
    resta invariata.
-   Moduli, jack e controlli sconosciuti vengono ignorati.
-   Dopo il caricamento il menu preset mostra CUSTOM PATCH.
-   Le patch precedenti all'introduzione di un modulo nuovo possono
    essere caricate; i moduli mancanti vengono collocati, quando
    previsto, nel loro slot predefinito.

### 8.3 Autosave

Dopo le modifiche, la patch viene salvata nel browser e ripristinata al
successivo START SYNTH.

L'autosave è locale: - è associato al browser e all'indirizzo
dell'app; - non sincronizza i dati tra dispositivi o browser; - non
sostituisce SAVE per trasferire una patch a un altro dispositivo.

RESET PATCH riporta alla patch di base BASIC SYNTH. Se il ripristino
automatico porta a una patch silenziosa, RESET PATCH permette di tornare
alla configurazione iniziale.

Il MUTE non fa parte della patch e si azzera al ricaricamento della
pagina.

------------------------------------------------------------------------

## 9. MIDI

### 9.1 Attivazione

1.  Premere START SYNTH.
2.  Premere ENABLE MIDI.
3.  Concedere al browser il permesso di accesso MIDI.
4.  Selezionare il dispositivo MIDI oppure tutti i dispositivi.
5.  Selezionare il canale Omni oppure un canale specifico da 1 a 16.

La scelta del dispositivo e del canale viene ricordata e il MIDI viene
riattivato automaticamente quando possibile.

### 9.2 Messaggi supportati

-   Note On.
-   Note Off.
-   Pitch bend, con intervallo ±2 semitoni.
-   Modulation wheel, CC 1.
-   All Notes Off.
-   All Sound Off.

La nota MIDI 60 corrisponde a C4 della tastiera virtuale. I controlli −
OCT / + OCT trasportano anche le note MIDI; la trasposizione della
tastiera hardware e quella dell'app si sommano.

Se il dispositivo selezionato viene scollegato, le note tenute vengono
rilasciate.

### 9.3 Limitazioni MIDI documentate

Nelle fasi iniziali dell'implementazione erano ignorati velocity e
sustain pedal. La modulation wheel è stata aggiunta successivamente
tramite CC 1. La conversazione non documenta l'implementazione di
velocity o sustain pedal nelle versioni successive: considerarli non
supportati salvo verifica nella build installata.

Il synth resta monofonico anche quando riceve accordi MIDI. La selezione
NOTE PRIORITY determina quale nota controlla la voce.

L'implementazione MIDI è stata testata con un dispositivo simulato in
Chromium; non risulta documentato un test conclusivo con una master
keyboard fisica.

------------------------------------------------------------------------

## 10. Tutorial e glossario

Il tutorial si apre con TUTORIAL ed è integrato nell'interfaccia.

### 10.1 Comportamento del pannello

-   Il pannello è mobile: si trascina dalla propria intestazione.
-   Può essere ridotto o chiuso.
-   Su schermi larghi può affiancarsi allo chassis; su schermi più
    stretti si colloca in una posizione flottante.
-   È possibile aprirlo prima di START SYNTH.
-   Le lezioni che richiedono un motore audio attivo restano
    disabilitate prima dell'avvio.

### 10.2 Lezioni

Nel corso dello sviluppo il tutorial è stato ampliato. Le lezioni
documentate includono:

1.  Basic concepts
2.  First sound
3.  Playing the keyboard
4.  The filter
5.  Envelope and VCA
6.  LFO: vibrato and wah
7.  Filter envelope
8.  Two oscillators and delay
9.  Sequencer
10. Modulation wheel
11. Arpeggiator
12. Module guide
13. No sound?

Sono inoltre state inserite lezioni specifiche su waveform mix e
oscillator sync. La numerazione e il numero esatto delle lezioni possono
variare con la versione del file `lessons.js`; l'elenco visibile
nell'app è quello da considerare definitivo.

### 10.3 Passaggi guidati

-   I cavi richiesti sono elencati nel pannello con un indicatore di
    completamento.
-   Quando un collegamento richiesto esiste, il relativo passaggio si
    completa automaticamente.
-   I jack da usare pulsano in oro; i moduli da regolare vengono
    evidenziati.
-   **Connect for me** esegue automaticamente il collegamento richiesto.
-   **Next** e **Back** permettono di navigare anche se il passaggio non
    è stato completato.
-   Alcune lezioni sostituiscono il patch corrente e riportano i
    controlli ai valori iniziali. Il tutorial avvisa prima di farlo.
-   Le lezioni di sola lettura non modificano il patch.

Le lezioni non salvano lo stato di completamento: dopo un ricaricamento
le spunte ripartono da zero.

### 10.4 MUTE nel tutorial

Le prime lezioni possono lasciare il suono attivo mentre si costruisce
la patch. MUTE è disponibile nella barra superiore, nell'intestazione
del tutorial e nei punti pertinenti del testo della lezione.

-   MUTE silenzia l'uscita con una rampa di 20 ms.
-   Non modifica cavi, controlli o preset.
-   Se un passaggio richiede di suonare una nota mentre l'uscita è muta,
    compare un avviso con UNMUTE.
-   Il LED SIGNAL indica la presenza del segnale nel percorso audio e
    può restare acceso anche quando l'uscita è muta.

### 10.5 Glossario contestuale

I termini tecnici sono sottolineati con puntini alla prima occorrenza in
ciascuna schermata. Il tooltip mostra il nome e una definizione. È
attivabile con mouse, Tab o tocco.

Il glossario copre circa 40 termini, tra cui VCO, VCF, VCA, LFO, ADSR,
CV, gate, envelope, cutoff, resonance, attack, decay, sustain, release,
1 V/octave, cent, detune, vibrato, modulation, jack, patch, delay,
feedback, noise, arpeggiator, HOLD, PWM e key tracking.

------------------------------------------------------------------------

## 11. Tablet, touch e PWA

### 11.1 Layout adattivo

Sono previsti due layout principali:

-   **Layout alto:** griglia 7 × 3, adatta a portrait e finestre quasi
    quadrate.
-   **Layout largo:** griglia 9 colonne × 2 righe, pensata per schermi
    landscape sufficientemente ampi.

Nel layout largo, la prima fila raccoglie principalmente il percorso
audio (VCO, NOISE, MIXER, VCF, VCA, DELAY, OUTPUT); la seconda raccoglie
i moduli di controllo e il sequencer. La disposizione precisa dipende
dalla build.

La scelta del layout è automatica: - su touch viene scelto il layout che
consente la scala maggiore; - con mouse il layout largo richiede una
finestra sufficientemente ampia; - ruotando il dispositivo o
ridimensionando la finestra, l'interfaccia può passare da un layout
all'altro.

### 11.2 Touch

-   Le aree sensibili dei jack sono più ampie della presa grafica.
-   Il trascinamento dei cavi e dei moduli è adattato alla scala del
    rack.
-   Il browser non dovrebbe interpretare l'interazione sui pannelli come
    scroll o zoom.
-   Il trascinamento dei moduli parte dalla barra del titolo.
-   La tastiera virtuale supporta il glissando con trascinamento del
    dito.

Il cablaggio con due tocchi (toccare prima il jack sorgente e poi quello
di destinazione) non risulta implementato nella conversazione: il metodo
disponibile è il trascinamento.

### 11.3 PWA e schermo intero

Oscillatorium è predisposto come Progressive Web App: - può essere
installato dal browser; - dispone di service worker per la cache
dell'app shell; - il manifest richiede l'orientamento landscape; -
l'installazione evita la barra degli indirizzi e recupera spazio
verticale; - FULL richiede lo schermo intero quando il browser lo
supporta.

Dopo aggiornamenti importanti della cache, può essere necessario
ricaricare o reinstallare la PWA. La conversazione documenta test PWA in
Chromium, ma non una verifica completa su ogni browser e dispositivo.

### 11.4 Smartphone

L'interfaccia non è stata progettata per essere comodamente utilizzabile
su smartphone. Il rack, i jack e i controlli richiedono spazio; ridurre
tutto a una scala molto piccola renderebbe il patching impreciso.
L'obiettivo dichiarato è l'uso su tablet, soprattutto in landscape, e su
desktop.

------------------------------------------------------------------------

## 12. Preset di lavoro consigliati

  Obiettivo                            Punto di partenza
  ------------------------------------ -------------------
  Imparare il percorso audio           BASIC SYNTH
  Vibrato semplice                     VIBRATO
  Battimenti tra oscillatori           DUAL VCO
  Filtro che si apre a ogni nota       FILTER ENVELOPE
  Rumore percussivo con eco            NOISE + DELAY
  Sequenza melodica ripetuta           SEQUENCE
  Linea con modulazione PWM            PWM LEAD
  Modulazione lenta da oscillatore 3   OSC 3 AS LFO
  Arpeggio                             ARPEGGIO

------------------------------------------------------------------------

## 13. Risoluzione dei problemi

### Non si sente nulla

Controllare in quest'ordine:

1.  START SYNTH è stato premuto?
2.  MUTE è attivo? In caso affermativo, premere UNMUTE.
3.  La catena audio arriva fino a OUTPUT?
4.  I cavi collegano uscite e ingressi compatibili?
5.  Il VCA riceve un inviluppo o ha un livello sufficiente?
6.  Il gate raggiunge l'ADSR?
7.  Il cutoff del VCF è troppo basso?
8.  Il volume di OUTPUT è a zero?
9.  Se si usa ARPEGGIATOR, HOLD è attivo e ci sono note memorizzate? Per
    fermarlo, HOLD OFF e rilascio di tutte le note.
10. Se si usa SEQUENCER, RUN è attivo e i passi hanno gate abilitato?

### L'arpeggiatore continua dopo aver rilasciato i tasti

Disattivare HOLD e rilasciare tutte le note. MUTE non ferma
l'arpeggiatore: silenzia soltanto l'uscita.

### Il sequencer non suona

-   Verificare RUN.
-   Controllare che i passi abbiano gate attivo.
-   Verificare i collegamenti PITCH CV → VCO e GATE OUT → ADSR.
-   Verificare che il VCO sia collegato al percorso audio.

### La modulation wheel non produce effetti

-   Verificare ENABLE MIDI se si usa una master keyboard.
-   Controllare che la ruota o CC 1 modifichi il valore MOD WHEEL.
-   Collegare KEYBOARD MOD CV a un ingresso di modulazione compatibile.
-   Per il vibrato, usare anche LFO OUT → VCO MOD CV e KEYBOARD MOD CV →
    LFO AMOUNT CV.

### Un cavo non si collega

-   Verificare la compatibilità tra tipo di uscita e tipo di ingresso.
-   Controllare che il jack di destinazione sia quello corretto.
-   Provare a trascinare partendo dall'altro estremo.
-   Se si vuole sostituire un collegamento, eliminare il cavo esistente
    e ricrearlo.

### Una patch non viene caricata

Un JSON malformato o non riconosciuto viene rifiutato. Il patch corrente
dovrebbe rimanere invariato. Usare un file esportato da Oscillatorium
con SAVE.

### La patch non compare su un altro dispositivo

L'autosave è locale al browser e all'indirizzo dell'app. Per trasferire
una patch usare SAVE sul primo dispositivo e LOAD sul secondo.

------------------------------------------------------------------------

## 14. Limiti e aspetti da non confondere

Oscillatorium riproduce una struttura modulare sottrattiva, ma non è una
replica circuitale di un Minimoog o di un sistema Moog storico.

Limiti e differenze esplicitamente emersi durante lo sviluppo:

-   **Monofonia:** non sono presenti più voci indipendenti.
-   **Modello analogico:** il filtro ladder e gli oscillatori sono
    modelli software; non è documentata una comparazione d'ascolto
    sistematica con hardware di riferimento.
-   **Comportamento dei componenti:** non sono riprodotte
    automaticamente tutte le non linearità, tolleranze, derive termiche
    e interazioni elettriche dei circuiti analogici.
-   **FM audio:** non è documentato un percorso generale per modulare il
    filtro a frequenza audio tramite i jack CV.
-   **Ingresso audio esterno:** non è documentato un ingresso per
    sorgenti audio esterne.
-   **Velocity e sustain MIDI:** non risultano documentati come
    implementati; la modulation wheel CC 1 e il pitch bend sono invece
    descritti.
-   **Registrazione audio:** è stata proposta come possibile funzione,
    ma la conversazione non documenta la sua implementazione.
-   **Accessibilità:** alcuni controlli, come i jack e le manopole,
    restano principalmente orientati al puntatore; la modulation wheel e
    alcuni controlli hanno supporto da tastiera, ma non è documentata
    una copertura completa ARIA.
-   **Compatibilità:** la maggior parte delle verifiche riportate è
    stata eseguita in Chromium. Firefox, Safari e hardware MIDI reale
    non risultano verificati in modo sistematico.
-   **Timing:** arpeggiatore e sequencer usano temporizzazione
    JavaScript; in condizioni di carico o con scheda in background può
    esserci jitter.
-   **Touch reale:** sono stati effettuati test con touch emulato, ma
    non una validazione completa su tablet fisico.

Questi limiti non impediscono l'uso didattico e sperimentale, ma vanno
tenuti presenti quando si valuta il prodotto come strumento musicale da
performance.

------------------------------------------------------------------------

## 15. Note tecniche e compatibilità

-   Motore audio: Web Audio API.
-   Codice applicativo: JavaScript senza framework, secondo quanto
    descritto nella conversazione.
-   Patching grafico: SVG con curve di Bézier.
-   Persistenza locale: `localStorage`.
-   Formato di scambio patch: JSON.
-   Ingresso MIDI: Web MIDI API, con richiesta di autorizzazione del
    browser.
-   Installazione: PWA tramite manifest e service worker.
-   Alcune funzioni DSP, tra cui oscillator sync, PWM e filtro ladder,
    dipendono da AudioWorklet. In modalità `file://` alcune funzioni non
    sono disponibili; per il funzionamento completo è preferibile
    servire l'app da un'origine HTTP/HTTPS.
-   La modalità `file://` non equivale all'esecuzione tramite un server
    web locale o un sito HTTPS.

------------------------------------------------------------------------

## 16. Riferimento rapido dei collegamenti

  -----------------------------------------------------------------------
  Risultato desiderato                Collegamento
  ----------------------------------- -----------------------------------
  Suonare un oscillatore              KEYBOARD PITCH CV → VCO PITCH CV;
                                      KEYBOARD GATE OUT → ADSR GATE IN

  Controllare il volume con ADSR      ADSR ENV OUT → VCA CV

  Filtrare il suono                   VCO AUDIO OUT → MIXER → VCF → VCA →
                                      OUTPUT

  Vibrato                             LFO OUT → VCO MOD CV

  Vibrato con modulation wheel        KEYBOARD MOD CV → LFO AMOUNT CV;
                                      LFO OUT → VCO MOD CV

  Wah                                 LFO OUT → VCF CUTOFF CV

  Inviluppo del filtro                ADSR 2 ENV OUT → ATT/OFFSET → VCF
                                      CUTOFF CV

  Tremolo                             LFO OUT → VCA CV

  PWM                                 LFO OUT → VCO PWM CV

  Key tracking                        KEYBOARD PITCH CV → VCF KEY CV;
                                      regolare KEY TRACK

  Arpeggio                            ARPEGGIATOR PITCH CV → VCO;
                                      ARPEGGIATOR GATE OUT → ADSR

  Sequenza                            SEQUENCER PITCH CV → VCO; SEQUENCER
                                      GATE OUT → ADSR

  VCO 3 come LFO                      VCO 3 RANGE LOW; CV OUT →
                                      ATT/OFFSET → ingresso CV
                                      compatibile
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 17. Copyright e licenza

Il progetto dichiara la licenza **GNU General Public License v3.0
(GPL-3.0)**.

**Officina degli Enigmi -- Copyright © 2026 by Alessandro Valli**
