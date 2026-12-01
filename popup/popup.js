const DEFAULT_SETTINGS = {
  minImages: 2,
  qualityMode: 'original',
  filenameTemplate: 'bsky/{handle}_{rkey}_{index}',
};

document.addEventListener('DOMContentLoaded', async () => {
  const minImagesEl = document.getElementById('minImages');
  const qualityModeEl = document.getElementById('qualityMode');
  const filenameTemplateEl = document.getElementById('filenameTemplate');
  const totalDownloadedEl = document.getElementById('totalDownloaded');
  const totalPostsEl = document.getElementById('totalPosts');
  const statusEl = document.getElementById('statusMessage');

  let statusTimer = null;

  function showSavedStatus(text = '設定を保存しました') {
    statusEl.textContent = text;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusEl.textContent = '';
    }, 1800);
  }

  try {
    const { settings, stats } = await chrome.storage.local.get([
      'settings',
      'stats',
    ]);
    const current = { ...DEFAULT_SETTINGS, ...(settings || {}) };

    minImagesEl.value = String(current.minImages);
    qualityModeEl.value = current.qualityMode;
    filenameTemplateEl.value = current.filenameTemplate;

    totalDownloadedEl.textContent = String(stats?.totalDownloaded || 0);
    totalPostsEl.textContent = String(stats?.totalPosts || 0);
  } catch (err) {
    console.error('[bskdown] Failed to load settings:', err);
  }

  async function saveSettings() {
    const nextSettings = {
      minImages: Number(minImagesEl.value) || 2,
      qualityMode: qualityModeEl.value,
      filenameTemplate: filenameTemplateEl.value,
    };

    try {
      await chrome.storage.local.set({ settings: nextSettings });
      showSavedStatus();
    } catch (err) {
      console.error('[bskdown] Failed to save settings:', err);
      statusEl.textContent = '保存に失敗しました';
    }
  }

  minImagesEl.addEventListener('change', saveSettings);
  qualityModeEl.addEventListener('change', saveSettings);
  filenameTemplateEl.addEventListener('change', saveSettings);
});
