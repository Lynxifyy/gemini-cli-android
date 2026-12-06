/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/* global document, window, IntersectionObserver, performance, requestAnimationFrame, setInterval, fetch */
(() => {
  const nav = document.getElementById('nav');
  const menuBtn = document.getElementById('menuBtn');
  const mobileMenu = document.getElementById('mobileMenu');
  const glow = document.getElementById('cursorGlow');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 18);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  menuBtn.addEventListener('click', () => {
    const open = mobileMenu.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  mobileMenu.querySelectorAll('a').forEach((link) =>
    link.addEventListener('click', () => {
      mobileMenu.classList.remove('open');
      menuBtn.setAttribute('aria-expanded', 'false');
    }),
  );

  if (!reduce && glow) {
    window.addEventListener(
      'pointermove',
      (event) => {
        glow.style.opacity = '1';
        glow.style.left = `${event.clientX}px`;
        glow.style.top = `${event.clientY}px`;
      },
      { passive: true },
    );
    window.addEventListener('pointerleave', () => {
      glow.style.opacity = '0';
    });
  }

  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !reduce) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px' },
    );
    reveals.forEach((element) => observer.observe(element));
  } else {
    reveals.forEach((element) => element.classList.add('visible'));
  }

  const counters = document.querySelectorAll('[data-count]');
  const animateCounter = (element) => {
    const target = Number(element.dataset.count);
    if (reduce || target === 0) {
      element.textContent = String(target);
      return;
    }
    const start = performance.now();
    const duration = 1200;
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = String(Math.round(target * eased));
      if (progress < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  if ('IntersectionObserver' in window) {
    const counterObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            animateCounter(entry.target);
            counterObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.5 },
    );
    counters.forEach((counter) => counterObserver.observe(counter));
  } else {
    counters.forEach(animateCounter);
  }

  const timer = document.getElementById('phoneTimer');
  if (timer && !reduce) {
    let seconds = 12;
    setInterval(() => {
      seconds += 1;
      timer.textContent = `${seconds}s`;
    }, 1000);
  }

  const version = document.getElementById('releaseVersion');
  const downloadLink = document.getElementById('downloadLink');
  const downloadLabel = document.getElementById('downloadLabel');
  const releaseNote = document.getElementById('releaseNote');
  const api =
    'https://api.github.com/repos/Lynxifyy/gemini-cli-android/releases/latest';
  fetch(api, { headers: { Accept: 'application/vnd.github+json' } })
    .then((response) => {
      if (!response.ok) throw new Error(`GitHub ${response.status}`);
      return response.json();
    })
    .then((release) => {
      const tag = release.tag_name || 'latest';
      const asset = (release.assets || []).find((item) =>
        /\.apk$/i.test(item.name),
      );
      if (version) version.textContent = tag;
      if (downloadLink && asset) {
        downloadLink.href = asset.browser_download_url;
        if (downloadLabel) downloadLabel.textContent = `Download ${asset.name}`;
      }
      if (releaseNote) {
        const size =
          asset && asset.size
            ? `${(asset.size / 1024 / 1024).toFixed(1)} MB`
            : 'signed APK';
        releaseNote.textContent = `${tag} · ${size} · ${release.published_at ? new Date(release.published_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'latest build'}`;
      }
    })
    .catch(() => {
      if (releaseNote)
        releaseNote.textContent =
          'Open the releases page for the latest signed APK.';
    });
})();
