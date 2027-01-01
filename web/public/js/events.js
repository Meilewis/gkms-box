import { setSupportBreakLevel, toggleCidolOwned } from './card-grid.js?v=20261229-v26';
import { HifParams, copyClipboard, el, hasOwn, showToast, state } from './core.js?v=20261229-v26';
import { handleExportImage, revokeExportImageUrl } from './export-image.js?v=20261229-v26';
import { closeModal, openModal, wireNativeModals } from './modals.js?v=20261229-v26';
import { renderAll } from './panels.js?v=20261229-v26';
import { handleConfirmShotImport, processShotFiles, resetScreenshotModalState } from './screenshot.js?v=20261229-v26';
import { handleImport, publishShortCode } from './share-import.js?v=20261229-v26';
import { getAllMaxSupportExportString, getCidolExportString, getSupportExportString, saveCidolState, saveHifParamsState, saveSupportState } from './storage.js?v=20261229-v26';

export function bindGlobalEvents() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.getAttribute('data-tab');
      renderAll();
    });
  });

  const bindCopyChip = (id, getCode, emptyMsg, okMsg) => {
    const node = el(id);
    const trigger = async () => {
      const code = getCode();
      if (!code) return showToast(emptyMsg);
      const ok = await copyClipboard(code);
      showToast(ok ? okMsg : '复制失败，请检查浏览器剪贴板权限', ok ? 2600 : 3400);
    };
    node.addEventListener('click', trigger);
  };
  bindCopyChip('chipCopySupport', getSupportExportString, '请先至少勾选 1 张支援卡', '已复制支援卡 Base64 代码');
  bindCopyChip('chipCopyCidol', getCidolExportString, '请先至少勾选 1 张角色卡', '已复制角色皮肤 Base64 代码');

  el('btnCopyBotCmd').addEventListener('click', async () => {
    const cmd = el('botCmdPreview').textContent;
    if (cmd) {
      const ok = await copyClipboard(cmd);
      showToast(ok ? '已复制 QQ 机器人绑定指令' : `复制失败，请手动复制：${cmd}`, ok ? 2600 : 3600);
    }
  });

  el('btnShortCode').addEventListener('click', publishShortCode);
  el('btnExportCurrentImg').addEventListener('click', () => handleExportImage(state.activeTab));
  el('btnExportAllImg').addEventListener('click', () => handleExportImage('all'));

  el('btnOpenImport').addEventListener('click', () => {
    if (!state.catalogReady) return showToast('卡池目录尚未加载完成，请稍后再试');
    el('importError').classList.add('hidden');
    el('importTextarea').value = '';
    openModal('importModal', el('importTextarea'));
  });
  el('btnConfirmImport').addEventListener('click', handleImport);

  if (el('btnCopyAllMaxSupport')) {
    el('btnCopyAllMaxSupport').addEventListener('click', async () => {
      const count = state.supportCatalog.length;
      if (!count) return showToast('卡池目录尚未加载完成');
      const code = getAllMaxSupportExportString();
      if (!code) return showToast('生成全解锁 S卡代码失败');
      const ok = await copyClipboard(code);
      showToast(
        ok
          ? `已生成并复制全解锁 S卡代码（共 ${count} 张全 4 破，未改动当前 BOX）`
          : '复制失败，请检查浏览器剪贴板权限',
        3200
      );
    });
  }

  el('btnOpenScreenshotImport').addEventListener('click', () => {
    if (!state.catalogReady) return showToast('卡池目录尚未加载完成，请稍后再试');
    resetScreenshotModalState();
    openModal('screenshotModal');
  });
  el('btnPickShots').addEventListener('click', (e) => {
    e.stopPropagation();
    el('shotFileInput').click();
  });
  el('shotDropZone').addEventListener('click', () => {
    el('shotFileInput').click();
  });
  el('shotDropZone').addEventListener('dragover', (e) => {
    e.preventDefault();
    el('shotDropZone').classList.add('is-dragover');
  });
  el('shotDropZone').addEventListener('dragleave', () => {
    el('shotDropZone').classList.remove('is-dragover');
  });
  el('shotDropZone').addEventListener('drop', (e) => {
    e.preventDefault();
    el('shotDropZone').classList.remove('is-dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      processShotFiles(e.dataTransfer.files);
    }
  });
  el('shotFileInput').addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) {
      processShotFiles(e.target.files);
    }
  });
  el('btnClearShots').addEventListener('click', resetScreenshotModalState);
  el('btnConfirmShotImport').addEventListener('click', handleConfirmShotImport);

  el('btnResetCurrent').addEventListener('click', () => {
    if (state.activeTab === 'support') {
      if (!state.catalogReady) return showToast('卡池目录尚未加载完成，无法清空');
      if (!confirm('确定要清空当前所有已勾选的支援卡吗？')) return;
      state.supportOwned = {};
      saveSupportState();
      renderAll();
      showToast('当前页数据已清空');
    } else if (state.activeTab === 'cidol') {
      if (!state.catalogReady) return showToast('卡池目录尚未加载完成，无法清空');
      if (!confirm('确定要清空当前所有已勾选的角色与皮肤吗？')) return;
      state.cidolOwned = {};
      saveCidolState();
      renderAll();
      showToast('当前页数据已清空');
    } else {
      state.hifParams = HifParams.getDefaultParams();
      saveHifParamsState();
      renderAll();
      showToast('已恢复全部 HIF 默认参数');
    }
  });

  const cardGridEl = el('cardGrid');
  cardGridEl.addEventListener('click', async (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    const copyBtn = target.closest('[data-copy-hif]');
    if (copyBtn) {
      e.stopPropagation();
      const cmd = copyBtn.getAttribute('data-copy-hif') || '';
      const defaultLabel = copyBtn.getAttribute('data-default-label') || '📋 复制配卡指令';
      const ok = await copyClipboard(cmd);
      if (ok) {
        showToast(`已复制：${cmd}`);
        if (copyBtn._copyTimer) clearTimeout(copyBtn._copyTimer);
        copyBtn.classList.add('is-copied');
        copyBtn.textContent = '✓ 已复制';
        copyBtn._copyTimer = setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          copyBtn.textContent = defaultLabel;
          copyBtn._copyTimer = null;
        }, 1400);
      } else {
        showToast(`复制失败，请手动复制：${cmd}`, 4000);
      }
      return;
    }

    const quickBtn = target.closest('[data-quick-lv]');
    if (quickBtn) {
      const wrap = quickBtn.closest('[data-s-card]');
      const key = wrap?.getAttribute('data-s-card');
      if (!key) return;
      const nextLv = Number(quickBtn.getAttribute('data-quick-lv'));
      const cur = hasOwn(state.supportOwned, key) ? state.supportOwned[key] : -1;
      setSupportBreakLevel(key, cur === nextLv ? -1 : nextLv);
      return;
    }

    const zone = target.closest('.tap-zone[data-step]');
    if (zone) {
      const wrap = zone.closest('[data-s-card]');
      const key = wrap?.getAttribute('data-s-card');
      if (!key) return;
      const cur = hasOwn(state.supportOwned, key) ? state.supportOwned[key] : -1;
      const step = Number(zone.getAttribute('data-step'));
      const next = Math.max(-1, Math.min(4, cur + step));
      if (next !== cur) setSupportBreakLevel(key, next);
      return;
    }

    const cidolCard = target.closest('[data-c-card]');
    if (cidolCard) {
      toggleCidolOwned(cidolCard.getAttribute('data-c-card'));
    }
  });

  cardGridEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (e.repeat) {
      if (
        !target.matches('input, textarea, select') &&
        (target.closest('[data-c-card]') ||
          target.closest('[data-quick-lv]') ||
          target.closest('[data-s-card]'))
      ) {
        e.preventDefault();
      }
      return;
    }
    if (target.closest('[data-copy-hif]')) return;
    const cidolCard = target.closest('[data-c-card]');
    if (!cidolCard) return;
    if (e.key === ' ') {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    toggleCidolOwned(cidolCard.getAttribute('data-c-card'));
  });

  cardGridEl.addEventListener('keyup', (e) => {
    if (e.key !== ' ') return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest('[data-copy-hif]')) return;
    const cidolCard = target.closest('[data-c-card]');
    if (cidolCard) {
      toggleCidolOwned(cidolCard.getAttribute('data-c-card'));
    }
  });

  el('imageModal')?.addEventListener('close', revokeExportImageUrl);
  window.addEventListener('pagehide', revokeExportImageUrl);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });
  wireNativeModals();
}
