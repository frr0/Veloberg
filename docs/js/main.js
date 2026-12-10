(function () {
  "use strict";

  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("nav-menu");

  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var isOpen = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
    });

    nav.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  var yearEls = document.querySelectorAll("[data-year]");
  var year = new Date().getFullYear();
  yearEls.forEach(function (el) {
    el.textContent = String(year);
  });

  // --- Language switch (IT / EN). The HTML is English; Italian replaces it on request. ---
  var IT = {
    "skip": "Vai al contenuto",
    "menu": "Menu",
    "nav.fitness": "Forma fisica",
    "nav.activities": "Attività",
    "nav.mobile": "App per telefono",
    "nav.studio": "Studio",
    "nav.login": "Accedi",
    "nav.signup": "Registrati",
    "hero.title": "Analisi dell'allenamento<span class=\"visually-hidden\">, </span><br />\n              <span class=\"text-accent\">Indoor smart trainer</span>",
    "hero.lead": "Forma fisica e recupero, record, ogni attività con mappa e grafici, i tratti che percorri più spesso e i piani di allenamento. Da Intervals.icu, Strava e file Garmin, più uno studio per pedalare gli allenamenti strutturati sullo smart trainer.",
    "hero.demo": "Apri la webapp &rarr;",
    "hero.try": "Prova la demo",
    "hero.apk": "App per Android e iPhone",
    "strip.today": "Oggi",
    "strip.fitness": "Forma fisica",
    "strip.records": "Record",
    "strip.activities": "Attività e mappe",
    "strip.stretches": "Tratti salvati",
    "strip.plans": "Allenamenti e piani",
    "strip.phone": "App per telefono",
    "strip.studio": "Studio indoor",
    "today.kicker": "Oggi",
    "today.title": "A che punto sei, ogni mattina",
    "today.desc": "Lo stato dell'allenamento da fitness, forma e carico settimanale rispetto al suo intervallo ottimale. Lo stato HRV dalla media di 7 giorni rispetto al tuo intervallo normale. I livelli di potenza da 15 secondi a un'ora, con un livello per sprint, VO2 max e soglia. Ognuno apre il suo grafico.",
    "fit.kicker": "Forma fisica",
    "fit.title": "Tutti i grafici del tuo allenamento in una pagina",
    "fit.desc": "Fitness, fatica e forma, stato dell'allenamento e carico settimanale, la forma delle prossime settimane dagli allenamenti pianificati, la curva di potenza con la potenza critica, HRV, frequenza a riposo, sonno, VO2 max, peso, passi, volume settimanale, tempo nelle zone ed efficienza. Scegli i grafici e il loro ordine, mostra un anno o qualsiasi periodo e trascina su un grafico per zoomare.",
    "fit.t1": "Previsione della forma dagli allenamenti pianificati",
    "fit.t2": "Curva di potenza e potenza critica",
    "fit.t3": "HRV, frequenza a riposo e sonno, con le medie a 7 giorni",
    "rec.kicker": "Record",
    "rec.title": "I tuoi migliori, di sempre o anno per anno",
    "rec.p": "Record di potenza da 5 secondi a un'ora, il tempo migliore su 10, 20, 40, 100 e fino a 200 km letto dalla traccia GPS di ogni uscita, l'uscita più lunga, il dislivello maggiore e la distanza di ogni anno. Fai clic su un record per aprire l'uscita che l'ha stabilito.",
    "rec.dt1": "Potenza",
    "rec.dd1": "Da 5 s a 1 h",
    "rec.dt2": "Distanza",
    "rec.dd2": "Da 10 a 200 km",
    "rec.dt3": "Periodo",
    "rec.dd3": "Sempre o un anno",
    "maps.kicker": "Attività",
    "maps.title": "Ogni attività con la sua mappa e i suoi grafici",
    "maps.p": "Apri qualsiasi uscita, registrata in Veloberg o sincronizzata da Intervals.icu, Strava e file Garmin <code>.fit</code>: il percorso sulla mappa accanto ad altitudine, frequenza cardiaca, potenza, velocità e cadenza, tutti sincronizzati. Trascina su un grafico per zoomare su un segmento e leggerne distanza, dislivello e pendenza.",
    "maps.dt1": "Livelli mappa",
    "maps.dd1": "Stradale, satellite e OSM",
    "maps.dt2": "Archivio",
    "maps.dd2": "Offline e nel database",
    "maps.dt3": "Sincronizzazione",
    "zones.kicker": "Analisi dell'uscita",
    "zones.title": "Zone, salite e deriva, uscita per uscita",
    "zones.p": "Il tempo nelle 7 zone di potenza e nelle tue zone di frequenza cardiaca, il <strong>W'bal</strong>, il disaccoppiamento aerobico, le salite trovate sulla traccia con pendenza e VAM, la curva di potenza dell'uscita contro la tua migliore, la potenza contro la frequenza cardiaca e il meteo.",
    "zones.dt1": "Zone",
    "zones.dd1": "Potenza e frequenza",
    "zones.dt2": "Salite",
    "zones.dd2": "Pendenza e VAM",
    "zones.dt3": "Resistenza",
    "zones.dd3": "W'bal e disaccoppiamento",
    "str.kicker": "Tratti salvati",
    "str.title": "Scegli un tratto, rivedi ogni volta che l'hai fatto",
    "str.p": "Trascina su un qualsiasi grafico di un'attività: il tratto diventa arancione sulla mappa e sui grafici, con potenza, frequenza cardiaca e velocità. Salvalo con un nome e Veloberg lo cerca in tutte le tue uscite, con il grafico del tempo di ogni passaggio per vedere se stai andando più forte.",
    "str.dt1": "Selezione",
    "str.dd1": "Trascina sui grafici",
    "str.dt2": "Ricerca",
    "str.dd2": "Tutte le uscite con GPS",
    "str.dt3": "Risultato",
    "str.dd3": "Tempo di ogni passaggio",
    "hist.kicker": "Progressi sulle tue strade",
    "hist.title": "Tutti i passaggi in un grafico",
    "hist.p": "I tratti salvati hanno il loro posto in Forma fisica, sul web e sul telefono. Aprine uno per vedere il tempo di ogni passaggio per data, con il tempo migliore evidenziato; fai clic su un passaggio per aprire quell'uscita con il tratto già selezionato.",
    "lib.kicker": "Allenamenti e piani",
    "lib.title": "Una libreria di allenamenti e piani di allenamento",
    "lib.p": "24 allenamenti strutturati, dal recupero al VO2 max e ai test FTP, e 4 piani da 3 a 8 settimane. Aggiungi un allenamento a un giorno o un piano intero da un lunedì: finisce nel calendario e con un tocco lo pedali nello studio in ERG.",
    "lib.dt1": "Allenamenti",
    "lib.dd1": "24 in 7 categorie",
    "lib.dt2": "Piani",
    "lib.dd2": "Base, Sweet Spot, FTP, VO2",
    "lib.dt3": "Pedalare",
    "lib.dd3": "Direttamente nello studio",
    "plan.kicker": "Piano di allenamento",
    "plan.title": "Piani che riempiono il calendario",
    "plan.p": "Aerobic Base, Sweet Spot Build, FTP Builder e VO2 Max Block finiscono in un calendario del mese accanto alle uscite fatte, colorate per carico; una spunta segna la seduta fatta come pianificata. Il carico pianificato entra anche nella previsione della forma, così vedi dove sta andando la tua forma prima di pedalare.",
    "mob.kicker": "Android e iPhone",
    "mob.title": "Lo stesso allenamento in tasca",
    "mob.desc": "L'app per telefono ha Oggi, tutti i grafici di Forma fisica, i record e i tratti salvati, le tue attività con mappa e grafici, il piano di allenamento e una schermata solo dati per collegare i rulli via Bluetooth e pedalare. Accedi una volta e il web e il telefono mostrano lo stesso account.",
    "ph.today": "Oggi",
    "ph.fitness": "Forma fisica",
    "ph.records": "Record",
    "ph.activity": "Attività",
    "ph.ride": "Pedalare",
    "dl.apk.meta": "~5 MB &middot; BLE nativo",
    "dl.apk.link": "Scarica &darr;",
    "dl.apk.link2": "Scarica &darr;",
    "dl.ipa.meta": "~2 MB &middot; Si installa con Sideloadly",
    "dl.web": "Webapp",
    "dl.web.link": "Apri &#8599;",
    "dl.web.meta": "Chrome / Edge &middot; installabile",
    "inst.kicker": "Consigliato",
    "inst.title": "Installa l'app dal browser",
    "inst.desc": "Il modo migliore per avere Veloberg è installarlo dal browser. Bastano pochi secondi, si apre a schermo intero con la sua icona come ogni altra app, si aggiorna da solo a ogni rilascio e su iPhone non ha il limite dei 7 giorni. Funziona in Chrome e nei browser basati su Chromium, come Edge, Brave e Samsung Internet.",
    "inst.and.meta": "Chrome",
    "inst.and.1": "Apri <a href=\"https://app.veloberg.cc/\">app.veloberg.cc</a> in Chrome.",
    "inst.and.2": "Tocca <b>Installa app</b> in alto nella pagina, oppure apri il menu con i tre puntini e scegli <b>Installa app</b>.",
    "inst.and.3": "Conferma: Veloberg compare tra le tue app e si apre a schermo intero.",
    "inst.ios.meta": "Safari o Chrome",
    "inst.ios.1": "Apri <a href=\"https://app.veloberg.cc/\">app.veloberg.cc</a> in Safari o Chrome.",
    "inst.ios.2": "Tocca <b>Condividi</b>, poi <b>Aggiungi alla schermata Home</b> (scorri l'elenco se non lo vedi).",
    "inst.ios.3": "Tocca <b>Aggiungi</b>: Veloberg compare nella schermata Home e si apre a schermo intero.",
    "inst.pc.title": "Computer",
    "inst.pc.meta": "Chrome o Edge",
    "inst.pc.1": "Apri <a href=\"https://app.veloberg.cc/\">app.veloberg.cc</a> in Chrome o Edge.",
    "inst.pc.2": "Fai clic su <b>Installa app</b> in alto nella pagina, oppure sull'icona di installazione a destra nella barra degli indirizzi.",
    "inst.pc.3": "Conferma: Veloberg si apre in una finestra sua e compare nel menu Start, nel Launchpad o nell'elenco delle app.",
    "inst.foot": "I sensori Bluetooth (rulli, fascia cardio) funzionano dal browser con Chrome ed Edge su Android e sui computer. Su iPhone il browser non può raggiungerli: per pedalare sui rulli da iPhone usa l'app per iPhone qui sotto.",
    "mob.foot": "L'app per iPhone non è sull'App Store: Sideloadly installa il file <code>.ipa</code> con il tuo Apple ID (con un ID gratuito va reinstallata ogni 7 giorni). Open source con licenza AGPL-3.0-or-later su <a href=\"https://github.com/frr0/Veloberg\">GitHub</a>.",
    "studio.kicker": "Studio indoor",
    "studio.title": "E in inverno, pedala in casa",
    "studio.desc": "Collega lo smart trainer via Bluetooth e pedala qualsiasi allenamento con il controllo ERG automatico, su una strada 3D leggera nel browser o su una schermata solo dati sul telefono. Senza trainer, il simulatore ti fa provare tutto.",
    "world.valley": "Valle",
    "world.alps": "Passo alpino",
    "world.coast": "Costa",
    "world.cross": "Ciclocross",
    "world.paris": "Parigi",
    "mood.day": "Giorno",
    "mood.golden": "Tramonto",
    "mood.mist": "Nebbia",
    "mood.night": "Notte",
    "row1.h": "Smart trainer con controllo ERG",
    "row1.p": "Trainer FTMS e Cycling Power, sensori di cadenza e di frequenza cardiaca via Bluetooth. Il trainer segue i watt obiettivo di ogni intervallo, e basta pedalare per far partire la sessione.",
    "row2.h": "Mondi 3D leggeri",
    "row2.p": "Una valle, un passo alpino in giorno di gara, una costa, New York, Parigi e una gara di ciclocross sulla neve, disegnati in Three.js senza download pesanti, con quattro luci e una modalità Eco per le GPU dei portatili. Premi <code>H</code> per liberare la strada o passa alla vista Classica.",
    "row3.h": "Qualsiasi allenamento, anche i file Zwift",
    "row3.p": "Gli allenamenti inclusi, le sedute pianificate con un tocco, o qualsiasi file Zwift <code>.zwo</code>.",
    "row4.h": "Salvato, e inviato a Intervals.icu",
    "row4.p": "Ogni sessione resta salvata in Veloberg ed esce come file <code>.fit</code> con un percorso GPS, pronto per Intervals.icu, Strava e Garmin Connect.",
    "foot.fitness": "Forma fisica",
    "foot.studio": "Studio",
    "foot.download": "Scarica",
    "foot.terms": "Termini",
    "title": "Veloberg | Analisi dell'allenamento e indoor cycling",
    "description": "Veloberg: una webapp e un'app per Android e iPhone per studiare il tuo allenamento (forma fisica, record, attività, mappe e tratti salvati) e pedalare allenamenti strutturati sullo smart trainer."
  };
  var STORAGE_KEY = "velopulse_lang";
  var english = {};
  var englishTitle = document.title;
  var descMeta = document.querySelector('meta[name="description"]');
  var englishDesc = descMeta ? descMeta.getAttribute("content") : "";

  document.querySelectorAll("[data-i18n]").forEach(function (el) {
    english[el.getAttribute("data-i18n")] = el.innerHTML;
  });

  function savedLang() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "it" || saved === "en") return saved;
    } catch (e) {
      /* storage unavailable */
    }
    var nav = (navigator.language || "").toLowerCase();
    return nav.indexOf("it") === 0 ? "it" : "en";
  }

  function applyLang(lang) {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      el.innerHTML = lang === "it" && IT[key] ? IT[key] : english[key];
    });
    document.title = lang === "it" ? IT.title : englishTitle;
    if (descMeta) descMeta.setAttribute("content", lang === "it" ? IT.description : englishDesc);
    document.querySelectorAll(".lang-toggle [data-lang]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-lang") === lang ? "true" : "false");
    });
    // The web app opens in the same language.
    document.querySelectorAll('a[href*="app.veloberg.cc"]').forEach(function (link) {
      var url = new URL(link.href);
      url.searchParams.set("lang", lang);
      link.href = url.toString();
    });
  }

  document.querySelectorAll(".lang-toggle [data-lang]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var lang = btn.getAttribute("data-lang");
      try {
        localStorage.setItem(STORAGE_KEY, lang);
      } catch (e) {
        /* storage unavailable */
      }
      applyLang(lang);
    });
  });

  applyLang(savedLang());
})();
