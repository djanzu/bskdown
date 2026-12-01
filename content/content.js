(() => {
  'use strict';

  const POST_SELECTOR =
    '[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"]';
  const CDN_IMAGE_RE =
    /^https:\/\/cdn\.bsky\.app\/img\/(?:feed_thumbnail|feed_fullsize)\/plain\/(did:[^/]+)\/([a-zA-Z0-9_-]+)(?:@([a-zA-Z0-9]+))?/i;
  const POST_PATH_RE = /\/profile\/([^/]+)\/post\/([^/?#]+)/;

  const BTN_CLASS = 'bskdown-btn';
  const BATCH_SIZE = 16;

  let currentSettings = {
    minImages: 2,
    qualityMode: 'original',
    filenameTemplate: 'bsky/{handle}_{rkey}_{index}',
  };

  let scanScheduled = false;
  let scanRunning = false;
  let rescanRequested = false;

  function getPostContainerFor(el) {
    return el?.closest(POST_SELECTOR) || null;
  }

  function isInsideQuotedOrExternal(img, postEl) {
    const titleQuote = img.closest('[title^="Post by "]');
    if (titleQuote && titleQuote !== postEl && postEl.contains(titleQuote)) {
      return true;
    }

    const nestedPostLink = img.closest('a[href*="/post/"]');
    if (
      nestedPostLink &&
      nestedPostLink !== postEl &&
      postEl.contains(nestedPostLink)
    ) {
      return true;
    }

    const externalLink = img.closest('a[target="_blank"], a[href^="http"]');
    if (
      externalLink &&
      externalLink !== postEl &&
      postEl.contains(externalLink)
    ) {
      return true;
    }

    return false;
  }

  function extractPostImages(postEl) {
    const imgs = postEl.querySelectorAll('img');
    const seen = new Set();
    const result = [];

    for (const img of imgs) {
      if (getPostContainerFor(img) !== postEl) continue;
      if (isInsideQuotedOrExternal(img, postEl)) continue;

      const src = img.getAttribute('src') || img.src || '';
      const match = src.match(CDN_IMAGE_RE);
      if (!match) continue;

      const did = decodeURIComponent(match[1]);
      const cid = match[2];
      const key = `${did}/${cid}`;
      if (seen.has(key)) continue;
      seen.add(key);

      result.push({
        url: src,
        did,
        cid,
      });
    }

    return result;
  }

  function extractPostMeta(postEl, images) {
    const testId = postEl.getAttribute('data-testid') || '';
    let handle = '';
    if (testId.startsWith('feedItem-by-')) {
      handle = testId.slice('feedItem-by-'.length);
    } else if (testId.startsWith('postThreadItem-by-')) {
      handle = testId.slice('postThreadItem-by-'.length);
    }

    let rkey = '';
    if (postEl.tagName === 'A') {
      const href = postEl.getAttribute('href') || '';
      const m = href.match(POST_PATH_RE);
      if (m) {
        handle = handle || decodeURIComponent(m[1]);
        rkey = m[2];
      }
    }

    if (!rkey) {
      const links = postEl.querySelectorAll('a[href*="/post/"]');
      for (const link of links) {
        if (getPostContainerFor(link) !== postEl) continue;
        if (link.closest('[title^="Post by "]')) continue;
        const href = link.getAttribute('href') || '';
        const m = href.match(POST_PATH_RE);
        if (m) {
          const linkAuthor = decodeURIComponent(m[1]);
          if (!handle || linkAuthor === handle || linkAuthor.startsWith('did:')) {
            handle = handle || linkAuthor;
            rkey = m[2];
            break;
          }
        }
      }
    }

    if (!rkey) {
      const locMatch = window.location.pathname.match(POST_PATH_RE);
      if (locMatch) {
        const locAuthor = decodeURIComponent(locMatch[1]);
        if (!handle || locAuthor === handle || locAuthor.startsWith('did:')) {
          handle = handle || locAuthor;
          rkey = locMatch[2];
        }
      }
    }

    if (!rkey && images.length > 0 && images[0].cid) {
      rkey = images[0].cid.slice(-10);
    }

    return {
      handle: handle || 'bluesky',
      rkey: rkey || 'post',
    };
  }

  function findControlsRow(postEl) {
    const selectors = [
      '[data-testid="postBookmarkBtn"]',
      '[data-testid="postShareBtn"]',
      '[data-testid="postDropdownBtn"]',
    ];
    for (const sel of selectors) {
      const candidates = postEl.querySelectorAll(sel);
      for (const candidate of candidates) {
        if (getPostContainerFor(candidate) === postEl && candidate.parentElement) {
          return {
            controlsRow: candidate.parentElement,
            referenceBtn: candidate,
          };
        }
      }
    }
    return null;
  }

  function getToastContainer() {
    let container = document.querySelector('.bskdown-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'bskdown-toast-container';
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast(message, variant = 'success') {
    const container = getToastContainer();
    const toast = document.createElement('div');
    toast.className = `bskdown-toast bskdown-toast--${variant}`;
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => {
      toast.classList.add('bskdown-toast--visible');
    });

    setTimeout(() => {
      toast.classList.remove('bskdown-toast--visible');
      setTimeout(() => toast.remove(), 220);
    }, 3000);
  }

  function createIconSvg(state, iconSize) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'bskdown-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', String(iconSize));
    svg.setAttribute('height', String(iconSize));

    if (state === 'loading') {
      svg.setAttribute('stroke-width', '2.2');
      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', '12');
      circle.setAttribute('cy', '12');
      circle.setAttribute('r', '9');
      circle.setAttribute('stroke-opacity', '0.25');
      const arc = document.createElementNS(NS, 'path');
      arc.setAttribute('d', 'M21 12a9 9 0 0 0-9-9');
      svg.append(circle, arc);
      return svg;
    }

    if (state === 'success') {
      svg.setAttribute('stroke-width', '2.2');
      const check = document.createElementNS(NS, 'path');
      check.setAttribute('d', 'M5 13l4 4L19 7');
      svg.append(check);
      return svg;
    }

    svg.setAttribute('stroke-width', '2');
    for (const d of [
      'M12 3v12',
      'M7 11l5 5 5-5',
      'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
    ]) {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  function setButtonVisual(btn, state, count, iconSize) {
    btn.dataset.state = state;
    const svg = createIconSvg(state, iconSize);
    const span = document.createElement('span');
    span.className = 'bskdown-count';
    span.textContent = String(count);
    btn.replaceChildren(svg, span);
  }

  function applyThemeColor(btn, referenceBtn) {
    const refSvg = referenceBtn.querySelector('svg');
    const colorTarget = refSvg || referenceBtn;
    const computedColor = window.getComputedStyle(colorTarget).color;
    if (computedColor) {
      btn.style.color = computedColor;
    }
  }

  function detectBigMode(referenceBtn) {
    const refSvg = referenceBtn.querySelector('svg');
    if (!refSvg) return false;
    const rect = refSvg.getBoundingClientRect();
    const attrW = Number(refSvg.getAttribute('width')) || 0;
    return Math.max(rect.width, attrW) >= 20;
  }

  function removeExistingButton(postEl) {
    const existing = postEl.querySelector(`.${BTN_CLASS}`);
    if (existing && getPostContainerFor(existing) === postEl) {
      existing.remove();
    }
  }

  function processPost(postEl) {
    const images = extractPostImages(postEl);
    const minRequired = Number(currentSettings.minImages) || 2;

    if (images.length < minRequired) {
      removeExistingButton(postEl);
      return;
    }

    const found = findControlsRow(postEl);
    if (!found) return;
    const { controlsRow, referenceBtn } = found;

    const imagesSig = images.map((i) => `${i.did}/${i.cid}`).join(',');
    const existing = controlsRow.querySelector(`:scope > .${BTN_CLASS}`);

    const isBig = detectBigMode(referenceBtn);
    const iconSize = isBig ? 20 : 18;

    if (existing) {
      if (existing.dataset.imagesSig === imagesSig) {
        return;
      }
      existing.dataset.imagesSig = imagesSig;
      existing.dataset.count = String(images.length);
      existing.setAttribute(
        'aria-label',
        `この投稿の画像 (${images.length}枚) を一括保存`
      );
      existing.title = `画像をまとめて保存 (${images.length}枚)`;
      if (existing.dataset.state !== 'loading') {
        setButtonVisual(existing, 'idle', images.length, iconSize);
      }
      return;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = isBig ? `${BTN_CLASS} ${BTN_CLASS}--big` : BTN_CLASS;
    btn.dataset.imagesSig = imagesSig;
    btn.dataset.count = String(images.length);
    btn.setAttribute(
      'aria-label',
      `この投稿の画像 (${images.length}枚) を一括保存`
    );
    btn.title = `画像をまとめて保存 (${images.length}枚)`;

    applyThemeColor(btn, referenceBtn);
    setButtonVisual(btn, 'idle', images.length, iconSize);

    // Prevent React Native Web <Link> ancestor on FeedItem from navigating on click
    const stopNav = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('mousedown', (e) => e.stopPropagation());

    btn.addEventListener('click', async (e) => {
      stopNav(e);
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation();
      }

      if (btn.dataset.state === 'loading') return;

      const freshImages = extractPostImages(postEl);
      const targets = freshImages.length > 0 ? freshImages : images;
      const meta = extractPostMeta(postEl, targets);

      setButtonVisual(btn, 'loading', targets.length, iconSize);

      try {
        const response = await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_POST_IMAGES',
          payload: {
            handle: meta.handle,
            rkey: meta.rkey,
            images: targets,
          },
        });

        if (response?.ok) {
          setButtonVisual(btn, 'success', targets.length, iconSize);
          showToast(`${response.downloaded}枚の画像を保存しました`, 'success');
        } else if (response?.partial) {
          setButtonVisual(btn, 'success', targets.length, iconSize);
          showToast(
            `${response.downloaded}/${response.total}枚を保存しました（${response.failed}枚失敗）`,
            'error'
          );
        } else {
          setButtonVisual(btn, 'error', targets.length, iconSize);
          showToast(
            response?.error || '画像のダウンロードに失敗しました',
            'error'
          );
        }
      } catch (err) {
        console.error('[bskdown] sendMessage failed:', err);
        setButtonVisual(btn, 'error', targets.length, iconSize);
        showToast('拡張機能との通信に失敗しました', 'error');
      }

      setTimeout(() => {
        if (btn.isConnected) {
          setButtonVisual(btn, 'idle', targets.length, iconSize);
          applyThemeColor(btn, referenceBtn);
        }
      }, 2200);
    });

    controlsRow.insertBefore(btn, controlsRow.firstChild);
  }

  async function runBatchedScan() {
    if (scanRunning) {
      rescanRequested = true;
      return;
    }
    scanRunning = true;

    try {
      do {
        rescanRequested = false;
        const posts = Array.from(document.querySelectorAll(POST_SELECTOR));
        for (let i = 0; i < posts.length; i += BATCH_SIZE) {
          const batch = posts.slice(i, i + BATCH_SIZE);
          await new Promise((resolve) =>
            requestAnimationFrame(() => {
              for (const postEl of batch) {
                if (postEl.isConnected) {
                  processPost(postEl);
                }
              }
              resolve();
            })
          );
          if (globalThis.scheduler?.yield) {
            await scheduler.yield();
          }
        }
      } while (rescanRequested);
    } finally {
      scanRunning = false;
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      void runBatchedScan();
    });
  }

  async function init() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      if (response?.ok && response.settings) {
        currentSettings = { ...currentSettings, ...response.settings };
      }
    } catch (err) {
      console.warn('[bskdown] Could not load settings, using defaults:', err);
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.settings?.newValue) {
        currentSettings = {
          ...currentSettings,
          ...changes.settings.newValue,
        };
        scheduleScan();
      }
    });

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.addedNodes.length > 0 || m.type === 'attributes') {
          scheduleScan();
          break;
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });

    scheduleScan();
  }

  void init();
})();
