import { getFilteredCidolSkins, getFilteredSupportCards } from './card-grid.js?v=20261203-v10';
import { CanvasExport, Codec, el, hasOwn, state } from './core.js?v=20261203-v10';
import { openModal } from './modals.js?v=20261203-v10';
import { renderHeaderActions } from './panels.js?v=20261203-v10';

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

    const exportSupportList =
      mode === 'cidol'
        ? []
        : mode === 'all'
          ? allOwnedSupport
          : filteredSupport.length
            ? filteredSupport
            : allOwnedSupport;
    const exportCidolList =
      mode === 'support'
        ? []
        : mode === 'all'
          ? allOwnedCidol
          : filteredCidol.length
            ? filteredCidol
            : allOwnedCidol;

    const summary = Codec.summarizeBox({
      supportMap: state.supportOwned,
      cidolSet: state.cidolOwned,
      supportCatalog: state.supportCatalog,
      cidolCatalog: state.cidolCatalog,
      characters: state.characters,
    });

    const dataUrl = await CanvasExport.renderSummaryCanvas({
      mode,
      supportList: exportSupportList,
      supportMap: state.supportOwned,
      cidolList: exportCidolList,
      characters: state.characters,
      cidolVariant: state.filters.cidolVariant,
      manifest: state.manifest,
      summary,
    });

    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      throw new Error('图片生成结果异常，请稍后重试。');
    }

    el('generatedPreviewImg').src = dataUrl;
    el('btnDownloadImage').href = dataUrl;
    el('btnDownloadImage').download = `gkms_box_${mode}_${Date.now()}.jpg`;
    openModal('imageModal', null, btn);
  } catch (err) {
    alert(err && err.message ? err.message : String(err));
  } finally {
    state.exportBusy = false;
    renderHeaderActions();
  }
}
