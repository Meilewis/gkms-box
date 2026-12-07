import { ScreenshotImporter, el, escapeHtml, fetchJsonSafe, showToast, state } from './core.js?v=20261207-v14';
import { closeModal } from './modals.js?v=20261207-v14';
import { renderAll } from './panels.js?v=20261207-v14';
import { saveSupportState } from './storage.js?v=20261207-v14';

export function resetScreenshotModalState() {
  state.shotRunId += 1;
  state.shotBusy = false;
  state.shotItems = [];
  state.shotScannedFiles = 0;
  el('shotFileInput').value = '';
  el('shotProgress').classList.add('hidden');
  el('shotProgress').textContent = '';
  el('shotError').classList.add('hidden');
  el('shotError').textContent = '';
  el('shotReviewSection').classList.add('hidden');
  el('shotResultGrid').replaceChildren();
  el('btnClearShots').classList.add('hidden');
  el('btnConfirmShotImport').disabled = true;
  el('btnConfirmShotImport').textContent = '确认导入支援卡';
}

async function ensureFingerprintDb() {
  if (state.fingerprintDb) return state.fingerprintDb;
  if (!ScreenshotImporter) {
    throw new Error('截图识别模块未能加载，请刷新页面后重试。');
  }
  const payload = await fetchJsonSafe('./data/support-fingerprints.json');
  state.fingerprintDb = ScreenshotImporter.decodeFingerprintDb(payload);
  return state.fingerprintDb;
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`无法读取图片文件：${file.name}`));
    };
    img.src = url;
  });
}

function updateShotConfirmButton() {
  const enabledCount = state.shotItems.filter((it) => it.enabled).length;
  const btn = el('btnConfirmShotImport');
  btn.disabled = state.shotBusy || enabledCount === 0;
  btn.textContent = enabledCount > 0 ? `确认导入 ${enabledCount} 张支援卡` : '确认导入支援卡';
}

function renderShotResults() {
  const reviewSection = el('shotReviewSection');
  const summaryEl = el('shotSummaryText');
  const grid = el('shotResultGrid');

  if (!state.shotItems.length) {
    reviewSection.classList.add('hidden');
    updateShotConfirmButton();
    return;
  }

  reviewSection.classList.remove('hidden');
  el('btnClearShots').classList.remove('hidden');

  const reviewCount = state.shotItems.filter((it) => it.needsReview).length;
  const warnHtml = reviewCount > 0 ? `<span class="warn-badge">${reviewCount} 张建议核对</span>` : '';
  summaryEl.innerHTML =
    `已扫描 <strong>${state.shotScannedFiles}</strong> 张截图，识别到 <strong>${state.shotItems.length}</strong> 张支援卡（已自动去重合并）${warnHtml}`;

  grid.innerHTML = state.shotItems
    .map((item, idx) => {
      const card = state.supportByKey[item.key];
      const cardName = card ? card.name : item.key;
      const rarityTag = card ? (card.rarity === '3' ? 'SSR' : 'SR') : '';
      const attrTag = card ? card.attr.toUpperCase() : '';
      const hasThumbImg = Boolean(card && state.manifestCardSet.has(card.key));
      const imgSrc = hasThumbImg ? `./${card.image}` : '';
      const thumbHtml = hasThumbImg
        ? `<img class="shot-thumb" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(cardName)}" loading="lazy">`
        : `<div class="shot-thumb vector-card-art plan-${escapeHtml((card && card.plan) || 'Common')}">
             <div class="vector-stripe"></div>
             <div class="vector-card-title">${escapeHtml(cardName)}</div>
           </div>`;
      const pctSim = Math.round((item.rawSim || 0) * 100);
      const pillClass = item.needsReview ? 'warn' : 'ok';
      const pillLabel = item.conflict
        ? `位置冲突待核对 ${pctSim}%`
        : item.needsReview
          ? `建议核对 ${pctSim}%`
          : `匹配 ${pctSim}%`;

      const candOptions = (item.candidates || [])
        .map((c) => {
          const cCard = state.supportByKey[c.key];
          const cLabel = cCard
            ? `${cCard.rarity === '3' ? 'SSR' : 'SR'} · ${cCard.name} (${Math.round(c.rawSim * 100)}%)`
            : c.key;
          return `<option value="${escapeHtml(c.key)}" ${c.key === item.key ? 'selected' : ''}>${escapeHtml(cLabel)}</option>`;
        })
        .join('');

      const lvBtns = [0, 1, 2, 3, 4]
        .map(
          (lv) =>
            `<button type="button" class="shot-lv-btn ${item.breakLevel === lv ? 'active' : ''}" data-shot-idx="${idx}" data-shot-lv="${lv}" aria-pressed="${item.breakLevel === lv ? 'true' : 'false'}">${lv}破</button>`
        )
        .join('');

      return `
        <div class="shot-item ${item.needsReview ? 'is-review' : ''} ${item.enabled ? '' : 'is-disabled'}" data-shot-card="${idx}">
          <div class="shot-item-head">
            <label class="shot-check-label">
              <input type="checkbox" data-shot-toggle="${idx}" ${item.enabled ? 'checked' : ''}>
              <span>${escapeHtml(rarityTag)} ${escapeHtml(attrTag)}</span>
            </label>
            <span class="shot-conf-pill ${pillClass}">${escapeHtml(pillLabel)}</span>
          </div>
          ${thumbHtml}
          <div class="shot-card-name" title="${escapeHtml(cardName)}">${escapeHtml(cardName)}</div>
          <div class="shot-lv-row">${lvBtns}</div>
          ${candOptions ? `<select class="shot-cand-select" data-shot-cand="${idx}" aria-label="切换 ${escapeHtml(cardName)} 的候选支援卡" title="识别偏差时可点此切换候选卡">${candOptions}</select>` : ''}
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-shot-toggle]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const idx = Number(cb.getAttribute('data-shot-toggle'));
      if (!state.shotItems[idx]) return;
      state.shotItems[idx].enabled = cb.checked;
      const cardEl = grid.querySelector(`[data-shot-card="${idx}"]`);
      if (cardEl) cardEl.classList.toggle('is-disabled', !cb.checked);
      updateShotConfirmButton();
    });
  });

  grid.querySelectorAll('[data-shot-lv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-shot-idx'));
      const lv = Number(btn.getAttribute('data-shot-lv'));
      const item = state.shotItems[idx];
      if (!item) return;
      item.breakLevel = lv;
      item.enabled = true;
      const cardEl = grid.querySelector(`[data-shot-card="${idx}"]`);
      if (cardEl) {
        cardEl.classList.remove('is-disabled');
        const chk = cardEl.querySelector(`[data-shot-toggle="${idx}"]`);
        if (chk) chk.checked = true;
        cardEl.querySelectorAll('.shot-lv-btn').forEach((b) => {
          const isMatch = Number(b.getAttribute('data-shot-lv')) === lv;
          b.classList.toggle('active', isMatch);
          b.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        });
      }
      updateShotConfirmButton();
    });
  });

  grid.querySelectorAll('[data-shot-cand]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number(sel.getAttribute('data-shot-cand'));
      const item = state.shotItems[idx];
      if (!item) return;
      const nextKey = sel.value;
      const dupIdx = state.shotItems.findIndex((other, i) => i !== idx && other.key === nextKey);
      if (dupIdx >= 0) {
        // 候选切换与已有项重名时合并去重，保留当前选中的突破数并提示
        state.shotItems[dupIdx].breakLevel = item.breakLevel;
        state.shotItems[dupIdx].enabled = true;
        state.shotItems[dupIdx].needsReview = false;
        state.shotItems[dupIdx].conflict = false;
        state.shotItems.splice(idx, 1);
        const dupCard = state.supportByKey[nextKey];
        showToast(`列表中已存在「${dupCard ? dupCard.name : nextKey}」，已合并为同一条目`, 2800);
      } else {
        item.key = nextKey;
        item.needsReview = false;
        item.conflict = false;
        item.enabled = true;
      }
      const scrollTop = el('screenshotModal').querySelector('.modal-body').scrollTop;
      renderShotResults();
      el('screenshotModal').querySelector('.modal-body').scrollTop = scrollTop;
    });
  });

  updateShotConfirmButton();
}

export async function processShotFiles(fileList) {
  if (!state.catalogReady) {
    showToast('卡池目录尚未加载完成，请稍后再试');
    return;
  }
  const files = Array.from(fileList || []).filter((f) => f && (!f.type || /^image\//i.test(f.type)));
  if (!files.length || state.shotBusy) return;

  const runId = ++state.shotRunId;
  const progressEl = el('shotProgress');
  const errEl = el('shotError');
  state.shotBusy = true;
  errEl.classList.add('hidden');
  progressEl.classList.remove('hidden');
  progressEl.textContent = '正在加载支援卡特征指纹库（仅首次需要）...';
  el('btnConfirmShotImport').disabled = true;

  try {
    const db = await ensureFingerprintDb();
    if (runId !== state.shotRunId) return;
    const allDetections = [];
    const fileStatuses = [];
    let validFiles = 0;

    for (let i = 0; i < files.length; i += 1) {
      if (runId !== state.shotRunId) return;
      const file = files[i];
      progressEl.textContent = `正在本地识别第 ${i + 1} / ${files.length} 张截图（长图自动分带扫描）：${file.name}...`;
      await new Promise((r) => setTimeout(r, 16));
      if (runId !== state.shotRunId) return;
      try {
        const img = await loadImageFile(file);
        if (runId !== state.shotRunId) return;
        const res = ScreenshotImporter.scanImageElement(img, db, state.supportByKey, {
          sourceName: `${i}:${file.name}`,
        });
        if (res.detections.length > 0) {
          validFiles += 1;
          allDetections.push(...res.detections);
          fileStatuses.push(`${file.name}（命中 ${res.detections.length} 格）`);
        } else {
          fileStatuses.push(`${file.name}（未检测到网格）`);
        }
      } catch (fileErr) {
        const reason = fileErr && fileErr.message ? fileErr.message : String(fileErr);
        fileStatuses.push(`${file.name}（失败：${reason}）`);
      }
    }

    if (runId !== state.shotRunId) return;
    if (allDetections.length === 0) {
      throw new Error(
        `未能从所选图片中检测到「支援卡一览」的 3 列卡池网格。请使用竖屏手机截取的「支援卡一览」界面（支持长图与分段截图，暂不支持横屏、iPad、深色界面或 P 卡截图）。文件状态：${fileStatuses.join('；')}`
      );
    }

    const merged = ScreenshotImporter.mergeRecognizedDetections(allDetections, state.supportByKey);
    state.shotScannedFiles = files.length;
    state.shotItems = merged.items.map((it) => ({
      ...it,
      enabled: true,
    }));

    progressEl.textContent =
      `识别完成：共读取 ${files.length} 张图片（${validFiles} 张有效命中），累计扫描 ${merged.totalScannedCards} 格，去重后得到 ${merged.uniqueCount} 张支援卡。明细：${fileStatuses.join('；')}`;
    renderShotResults();
  } catch (err) {
    if (runId !== state.shotRunId) return;
    errEl.textContent = err && err.message ? err.message : String(err);
    errEl.classList.remove('hidden');
    progressEl.classList.add('hidden');
  } finally {
    if (runId === state.shotRunId) {
      state.shotBusy = false;
      el('shotFileInput').value = '';
      updateShotConfirmButton();
    }
  }
}

export function handleConfirmShotImport() {
  const selected = state.shotItems.filter((it) => it.enabled && state.supportByKey[it.key]);
  if (!selected.length) return;

  const modeRadio = document.querySelector('input[name="shotImportMode"]:checked');
  const mode = modeRadio ? modeRadio.value : 'merge';
  const nextOwned = mode === 'replace' ? {} : { ...state.supportOwned };

  for (const item of selected) {
    nextOwned[item.key] = item.breakLevel;
  }

  state.supportOwned = nextOwned;
  saveSupportState();
  state.activeTab = 'support';
  closeModal('screenshotModal');
  renderAll();
  showToast(`已从截图导入 ${selected.length} 张支援卡！点击“生成并复制 9 位短码”即可发给 QQ 机器人绑定`, 3400);
}
