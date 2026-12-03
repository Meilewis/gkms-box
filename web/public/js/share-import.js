import { Codec, copyClipboard, el, showToast, state } from './core.js?v=20261203-v10';
import { closeModal } from './modals.js?v=20261203-v10';
import { renderAll, renderHeaderActions } from './panels.js?v=20261203-v10';
import { getCidolExportString, getSupportExportString, saveCidolState, saveSupportState } from './storage.js?v=20261203-v10';

export async function publishShortCode() {
  const box = getSupportExportString();
  const cidol = getCidolExportString();
  if (!box && !cidol) return;

  state.shortBusy = true;
  el('btnShortCode').textContent = '正在写入云端短码...';
  renderHeaderActions();

  try {
    const res = await fetch('./api/binds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ box, cidol }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 503 || res.status === 404 || res.status === 405) {
        throw new Error(
          data.message ||
            '短码云端服务尚未启用（需先部署到 Cloudflare Pages 并绑定 BOX_BINDS KV）；现在可先直接复制下方的 Base64 代码发给机器人绑定！'
        );
      }
      throw new Error(data.message || `请求失败 (${res.status})`);
    }

    const code = typeof data.code === 'string' ? data.code.trim().toLowerCase() : '';
    if (!Codec.SHORT_CODE_RE.test(code)) {
      throw new Error('短码服务返回格式异常，请稍后重试或改用 Base64 长码。');
    }
    const botCmd = `@机器人 绑定box ${code}`;
    el('shortCodeValue').textContent = code;
    el('botCmdPreview').textContent = botCmd;
    el('shortCodeBanner').classList.remove('hidden');

    const copied = await copyClipboard(code);
    showToast(
      copied ? `短码 ${code} 已生成并复制到剪贴板！` : `短码 ${code} 已生成，请点击下方复制指令或手动复制`,
      3400
    );
  } catch (err) {
    alert(err && err.message ? err.message : String(err));
  } finally {
    state.shortBusy = false;
    el('btnShortCode').textContent = '生成并复制 9 位短码 (g########)';
    renderHeaderActions();
  }
}

export async function handleImport() {
  if (!state.catalogReady) {
    showToast('卡池目录尚未加载完成，请稍后再试');
    return;
  }
  if (state.importBusy) return;
  const raw = el('importTextarea').value.trim();
  const errEl = el('importError');
  const confirmBtn = el('btnConfirmImport');
  errEl.classList.add('hidden');
  if (!raw) {
    errEl.textContent = '请先粘贴代码或短码';
    errEl.classList.remove('hidden');
    return;
  }

  state.importBusy = true;
  confirmBtn.disabled = true;
  confirmBtn.textContent = '正在解析...';

  try {
    const detected = Codec.detectCodePayload(raw, state.supportByKey, state.cidolByKey);
    if (detected.kind === 'short') {
      const res = await fetch(`./api/binds/${encodeURIComponent(detected.code)}`, { cache: 'no-store' });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.message || `短码读取失败 (${res.status})`);
      }
      if (!el('importModal').open || el('importModal').hasAttribute('data-closing')) {
        return;
      }

      const decSup = payload.box
        ? Codec.decodeSupportBox(payload.box, state.supportByKey)
        : { ok: true, items: [], map: {} };
      if (!decSup.ok) throw new Error(decSup.error);

      const decCid = payload.cidol
        ? Codec.decodeCidolBox(payload.cidol, state.cidolByKey)
        : { ok: true, items: [], set: {} };
      if (!decCid.ok) throw new Error(decCid.error);

      if (decSup.items.length === 0 && decCid.items.length === 0) {
        throw new Error('该短码中没有任何有效卡片数据');
      }

      const hasLocalAny =
        Object.keys(state.supportOwned).length > 0 || Object.keys(state.cidolOwned).length > 0;
      if (
        hasLocalAny &&
        !confirm('导入短码将用云端完整快照覆盖当前本地的支援卡与角色皮肤记录（未含分区将清空），确定继续吗？')
      ) {
        return;
      }

      state.supportOwned = decSup.map;
      saveSupportState();
      state.cidolOwned = decCid.set;
      saveCidolState();

      closeModal('importModal');
      renderAll();
      showToast(`短码导入成功：S卡 ${decSup.items.length} 张、P卡 ${decCid.items.length} 项`);
      return;
    }

    if (detected.kind === 'support') {
      if (
        Object.keys(state.supportOwned).length > 0 &&
        !confirm('当前已有已勾选的支援卡，导入将覆盖现有支援卡记录，确定继续吗？')
      ) {
        return;
      }
      state.supportOwned = detected.decoded.map;
      saveSupportState();
      state.activeTab = 'support';
      closeModal('importModal');
      renderAll();
      showToast(`支援卡导入成功：共 ${detected.decoded.items.length} 张`);
      return;
    }

    if (detected.kind === 'cidol') {
      if (
        Object.keys(state.cidolOwned).length > 0 &&
        !confirm('当前已有已勾选的角色与皮肤，导入将覆盖现有角色皮肤记录，确定继续吗？')
      ) {
        return;
      }
      state.cidolOwned = detected.decoded.set;
      saveCidolState();
      state.activeTab = 'cidol';
      closeModal('importModal');
      renderAll();
      showToast(`角色皮肤导入成功：共 ${detected.decoded.items.length} 项`);
      return;
    }

    throw new Error(detected.error || '无法识别的代码格式');
  } catch (err) {
    errEl.textContent = err && err.message ? err.message : String(err);
    errEl.classList.remove('hidden');
  } finally {
    state.importBusy = false;
    confirmBtn.disabled = false;
    confirmBtn.textContent = '解析并导入';
  }
}
