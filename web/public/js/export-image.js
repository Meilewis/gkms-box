import { getFilteredCidolSkins, getFilteredSupportCards } from './card-grid.js?v=20261229-v26';
import { CanvasExport, Codec, el, hasOwn, showToast, state } from './core.js?v=20261229-v26';
import { openModal } from './modals.js?v=20261229-v26';
import { renderHeaderActions } from './panels.js?v=20261229-v26';

const PLAN_LABELS = {
  Sense: '感性',
  Logic: '理性',
  Anomaly: '非凡',
  Common: '通用',
};

export function revokeExportImageUrl() {
  if (state.currentExportBlobUrl) {
    try {
      URL.revokeObjectURL(state.currentExportBlobUrl);
    } catch { /* ignore */ }
    state.currentExportBlobUrl = '';
  }
  const previewImg = el('generatedPreviewImg');
  if (previewImg && previewImg.getAttribute('src')?.startsWith('blob:')) {
    previewImg.removeAttribute('src');
  }
  const dlLink = el('btnDownloadImage');
  if (dlLink && dlLink.getAttribute('href')?.startsWith('blob:')) {
    dlLink.removeAttribute('href');
  }
}

function buildActiveFilterNote(mode) {
  const f = state.filters;
  if (mode === 'support') {
    const parts = [];
    if (f.supportRarity.length) {
      parts.push(f.supportRarity.map((r) => (r === '3' ? 'SSR' : 'SR')).join('/'));
    }
    if (f.supportAttr.length) {
      parts.push(f.supportAttr.map((a) => a.toUpperCase()).join('/'));
    }
    if (f.supportPlan.length) {
      parts.push(f.supportPlan.map((p) => PLAN_LABELS[p] || p).join('/'));
    }
    if (f.supportOwnedMode === 'unowned') {
      parts.push('未持有');
    }
    const q = f.supportQuery.trim();
    if (q) {
      parts.push(`搜索「${q}」`);
    }
    return parts.length ? `筛选：${parts.join(' · ')}` : '';
  }
  if (mode === 'cidol') {
    const parts = [];
    if (f.cidolCharacter !== 'all') {
      parts.push(state.characters[f.cidolCharacter] || f.cidolCharacter.toUpperCase());
    }
    if (f.cidolPlan.length) {
      parts.push(f.cidolPlan.map((p) => PLAN_LABELS[p] || p).join('/'));
    }
    if (f.cidolOwnedMode === 'unowned') {
      parts.push('未持有');
    }
    const q = f.cidolQuery.trim();
    if (q) {
      parts.push(`搜索「${q}」`);
    }
    return parts.length ? `筛选：${parts.join(' · ')}` : '';
  }
  return '';
}

export async function handleExportImage(mode) {
  if (state.exportBusy) return;
  if (mode !== 'support' && mode !== 'cidol' && mode !== 'all') return;
  const btn = mode === 'all' ? el('btnExportAllImg') : el('btnExportCurrentImg');
  const labelEl = mode === 'all' ? el('btnExportAllLabel') : el('btnExportCurrentLabel');
  state.exportBusy = true;
  if (labelEl) labelEl.textContent = '正在生成长图...';
  renderHeaderActions();

  try {
    const allOwnedSupport = state.supportCatalog.filter((c) => hasOwn(state.supportOwned, c.key));
    const charOrder = Object.keys(state.characters);
    const allOwnedCidol = state.cidolCatalog
      .filter((s) => hasOwn(state.cidolOwned, s.key) && !!state.cidolOwned[s.key])
      .sort((a, b) => {
        const ia = charOrder.indexOf(a.character);
        const ib = charOrder.indexOf(b.character);
        return (
          (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) ||
          Number(b.rarity) - Number(a.rarity) ||
          b.number.localeCompare(a.number)
        );
      });

    const filteredSupport = getFilteredSupportCards().filter((c) => hasOwn(state.supportOwned, c.key));
    const filteredCidol = getFilteredCidolSkins().filter((s) => !!state.cidolOwned[s.key]);
    const rawFilterNote = buildActiveFilterNote(mode);

    let filterNote = '';
    let fallbackFromEmptyFilter = false;
    let exportSupportList = [];
    let exportCidolList = [];

    if (mode === 'all') {
      exportSupportList = allOwnedSupport;
      exportCidolList = allOwnedCidol;
    } else if (mode === 'support') {
      if (filteredSupport.length > 0) {
        exportSupportList = filteredSupport;
        if (rawFilterNote) {
          filterNote = rawFilterNote;
        }
      } else {
        exportSupportList = allOwnedSupport;
        if (rawFilterNote) fallbackFromEmptyFilter = true;
      }
    } else if (mode === 'cidol') {
      if (filteredCidol.length > 0) {
        exportCidolList = filteredCidol;
        if (rawFilterNote) {
          filterNote = rawFilterNote;
        }
      } else {
        exportCidolList = allOwnedCidol;
        if (rawFilterNote) fallbackFromEmptyFilter = true;
      }
    }

    const summary = Codec.summarizeBox({
      supportMap: state.supportOwned,
      cidolSet: state.cidolOwned,
      supportCatalog: state.supportCatalog,
      cidolCatalog: state.cidolCatalog,
      characters: state.characters,
    });

    const exported = await CanvasExport.renderSummaryCanvas({
      mode,
      supportList: exportSupportList,
      supportMap: state.supportOwned,
      cidolList: exportCidolList,
      characters: state.characters,
      cidolVariant: state.filters.cidolVariant,
      manifest: state.manifest,
      summary,
      filterNote,
    });

    const outUrl = typeof exported === 'string' ? exported : exported?.url;
    const isObjectUrl = Boolean(exported && typeof exported === 'object' && exported.isObjectUrl);
    const ext = (exported && typeof exported === 'object' && exported.ext) || 'png';

    if (typeof outUrl !== 'string' || (!outUrl.startsWith('blob:') && !outUrl.startsWith('data:image/'))) {
      throw new Error('图片生成结果异常，请稍后重试。');
    }

    revokeExportImageUrl();
    if (isObjectUrl) {
      state.currentExportBlobUrl = outUrl;
    }

    const modalTitleEl = el('imageModalTitle');
    if (modalTitleEl) {
      if (filterNote) {
        const shownCount = mode === 'support' ? exportSupportList.length : exportCidolList.length;
        const totalOwned = mode === 'support' ? allOwnedSupport.length : allOwnedCidol.length;
        modalTitleEl.textContent = `生成的汇总长图 · ${filterNote}（展示 ${shownCount}/${totalOwned}，手机端可长按保存）`;
      } else {
        modalTitleEl.textContent = '生成的汇总长图（手机端可长按保存）';
      }
    }

    el('generatedPreviewImg').src = outUrl;
    el('btnDownloadImage').href = outUrl;
    el('btnDownloadImage').download = `gkms_box_${mode}_${Date.now()}.${ext}`;
    openModal('imageModal', null, btn);

    if (fallbackFromEmptyFilter) {
      showToast('当前筛选条件下无已持有卡片，已自动导出全部已持有卡片', 3200);
    } else if (filterNote) {
      showToast(`已按当前筛选条件导出局部汇总图（${filterNote}）`, 3000);
    }
  } catch (err) {
    alert(err && err.message ? err.message : String(err));
  } finally {
    state.exportBusy = false;
    renderHeaderActions();
  }
}
