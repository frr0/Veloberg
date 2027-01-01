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

  // --- Hero video: loops by itself unless less motion is asked for. ---
  // Without JavaScript, or with reduced motion, it keeps the native controls and
  // waits; otherwise it starts, with a button to pause it (WCAG 2.2.2).
  var video = document.querySelector(".hero-video");
  var videoToggle = document.querySelector(".video-toggle");
  if (video && videoToggle && window.matchMedia && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    var syncToggle = function () {
      videoToggle.classList.toggle("is-paused", video.paused);
    };
    video.controls = false;
    videoToggle.hidden = false;
    video.addEventListener("play", syncToggle);
    video.addEventListener("pause", syncToggle);
    videoToggle.addEventListener("click", function () {
      if (!video.paused) {
        video.pause();
        return;
      }
      var resumed = video.play();
      if (resumed) resumed.catch(syncToggle);
    });
    syncToggle();
    var started = video.play();
    // Autoplay refused (data or battery saver): the button still starts it.
    if (started) started.catch(syncToggle);
  }

  var yearEls = document.querySelectorAll("[data-year]");
  var year = new Date().getFullYear();
  yearEls.forEach(function (el) {
    el.textContent = String(year);
  });

  // --- Language: English at /, Italian at /it/ (built by scripts/landing-it.mjs). ---
  // The switch is a pair of links; the choice is remembered. Without a choice,
  // an Italian browser landing on the English page goes to /it/. Crawlers keep no
  // choice and do not use Italian, so each page is indexed as it is.
  var STORAGE_KEY = "velopulse_lang";
  var pageLang = document.documentElement.lang === "it" ? "it" : "en";
  var target = { it: "/it/", en: "/" };

  document.querySelectorAll(".lang-toggle [data-lang]").forEach(function (link) {
    link.addEventListener("click", function () {
      try {
        localStorage.setItem(STORAGE_KEY, link.getAttribute("data-lang"));
      } catch (e) {
        /* storage unavailable */
      }
    });
  });

  var saved = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    /* storage unavailable */
  }
  // Coming from the other page means a choice was just made, even where
  // storage is unavailable: never send the visitor back.
  var fromOtherPage = false;
  try {
    var ref = new URL(document.referrer);
    fromOtherPage = ref.host === window.location.host && (ref.pathname.indexOf("/it/") === 0) !== (pageLang === "it");
  } catch (e) {
    /* no referrer */
  }
  var wanted =
    saved === "it" || saved === "en"
      ? saved
      : !fromOtherPage && pageLang === "en" && (navigator.language || "").toLowerCase().indexOf("it") === 0
      ? "it"
      : pageLang;
  // The web app opens in the language of the page (the Italian page has it in its links).
  if (pageLang === "en") {
    document.querySelectorAll('a[href*="app.veloberg.cc"]').forEach(function (link) {
      var url = new URL(link.href);
      url.searchParams.set("lang", "en");
      link.href = url.toString();
    });
  }
  if (wanted !== pageLang) {
    window.location.replace(target[wanted] + window.location.hash);
  }
})();
