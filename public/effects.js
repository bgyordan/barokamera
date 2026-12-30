// Леки ефекти: плавна поява на картите при скролване и мехурчета в синята лента.
// Без скрипт или при „намалено движение“ в настройките всичко си стои видимо и неподвижно.
(function () {
  if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var io = new IntersectionObserver(function (entries) {
    var n = 0;
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target;
      io.unobserve(el);
      el.style.animationDelay = Math.min(n++, 5) * 80 + "ms";
      el.classList.add("rv-in");
      el.addEventListener("animationend", function done(ev) {
        if (ev.target !== el) return;
        el.removeEventListener("animationend", done);
        el.classList.remove("rv", "rv-in");
        el.style.animationDelay = "";
      });
    });
  }, { rootMargin: "0px 0px -40px 0px" });

  document.querySelectorAll(
    ".soft-card, .effect-item, .stat-item, .cond-primary-item, .gallery-thumb, .relative-item, .pricing-cards, .video-wrap, .booking-box, .cta-strip h2, .absolute-box"
  ).forEach(function (el) {
    // само това, което още не се вижда – да няма премигване при отваряне
    if (el.getBoundingClientRect().top > window.innerHeight) { el.classList.add("rv"); io.observe(el); }
  });

  document.querySelectorAll(".cta-strip").forEach(function (strip) {
    var box = document.createElement("div");
    box.className = "cta-bubbles";
    box.setAttribute("aria-hidden", "true");
    [[6, 34, 11, 0], [18, 16, 8, 3], [33, 48, 13, 5], [47, 20, 9, 1], [60, 30, 12, 7], [74, 14, 8, 4], [86, 42, 14, 2], [94, 18, 10, 6]].forEach(function (b) {
      var i = document.createElement("i");
      i.style.cssText = "left:" + b[0] + "%;width:" + b[1] + "px;height:" + b[1] + "px;animation-duration:" + b[2] + "s;animation-delay:-" + b[3] + "s";
      box.appendChild(i);
    });
    strip.insertBefore(box, strip.firstChild);
    // мехурчетата се движат само докато лентата е на екрана
    new IntersectionObserver(function (es) { box.classList.toggle("on", es[0].isIntersecting); }).observe(strip);
  });
})();
