(function () {
  'use strict';

  var header = document.querySelector('.site-header');
  var nav = document.getElementById('site-nav');
  var toggle = document.getElementById('nav-toggle');

  // Sticky header background once the page has scrolled.
  var updateHeader = function () {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 12);
  };
  updateHeader();
  window.addEventListener('scroll', updateHeader, { passive: true });

  // Mobile navigation.
  var closeNav = function () {
    if (!nav || !toggle) return;
    nav.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open menu');
  };

  if (nav && toggle) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });

    nav.addEventListener('click', function (event) {
      if (event.target && event.target.tagName === 'A') closeNav();
    });

    document.addEventListener('click', function (event) {
      if (!nav.classList.contains('is-open')) return;
      if (nav.contains(event.target) || toggle.contains(event.target)) return;
      closeNav();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeNav();
    });
  }

  // Screenshot gallery.
  var galleryImage = document.getElementById('gallery-image');
  var galleryTitle = document.getElementById('gallery-title');
  var thumbs = Array.prototype.slice.call(document.querySelectorAll('.gallery-thumb'));

  var selectThumb = function (thumb) {
    if (!galleryImage || !thumb) return;
    var image = thumb.getAttribute('data-image');
    var title = thumb.getAttribute('data-title');
    var alt = thumb.getAttribute('data-alt') || title || '';
    if (image && galleryImage.getAttribute('src') !== image) {
      galleryImage.classList.add('is-swapping');
      var swap = function () {
        galleryImage.src = image;
        galleryImage.alt = alt;
        galleryImage.classList.remove('is-swapping');
      };
      window.setTimeout(swap, 120);
    }
    if (galleryTitle && title) galleryTitle.innerHTML = title;
    thumbs.forEach(function (item) {
      var active = item === thumb;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  };

  thumbs.forEach(function (thumb, index) {
    thumb.addEventListener('click', function () {
      selectThumb(thumb);
    });
    thumb.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      var direction = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
      var next = thumbs[(index + direction + thumbs.length) % thumbs.length];
      next.focus();
      selectThumb(next);
    });
  });

  // Scroll-reveal animations.
  var reveals = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  if ('IntersectionObserver' in window && reveals.length > 0) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.06, rootMargin: '0px 0px -8% 0px' },
    );
    reveals.forEach(function (el) {
      observer.observe(el);
    });
  } else {
    reveals.forEach(function (el) {
      el.classList.add('is-visible');
    });
  }

  // FAQ: keep one answer open at a time.
  var faqItems = Array.prototype.slice.call(document.querySelectorAll('.faq-list details'));
  faqItems.forEach(function (item) {
    item.addEventListener('toggle', function () {
      if (!item.open) return;
      faqItems.forEach(function (other) {
        if (other !== item) other.open = false;
      });
    });
  });

  // Footer year.
  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());
})();
