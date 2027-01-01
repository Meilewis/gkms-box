import { el, isReducedMotion, state } from './core.js?v=20261229-v26';

let _supportsDisplayTransition;
function canTransitionDisplay() {
  if (_supportsDisplayTransition !== undefined) return _supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  _supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return _supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

const modalOpeners = new WeakMap();

function restoreModalFocus(dialog) {
  const opener = modalOpeners.get(dialog);
  modalOpeners.delete(dialog);
  if (opener && opener.isConnected && !opener.disabled && typeof opener.focus === 'function') {
    try {
      opener.focus({ preventScroll: true });
    } catch {
      try { opener.focus(); } catch { /* ignore */ }
    }
  }
}

export function openModal(id, focusTarget, openerEl) {
  const dialog = el(id);
  if (!dialog) return;
  const opener =
    openerEl instanceof HTMLElement
      ? openerEl
      : document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)
        ? document.activeElement
        : null;
  if (opener) {
    modalOpeners.set(dialog, opener);
  }
  dialog.removeAttribute('data-closing');
  if (!dialog.open) {
    dialog.showModal();
  }
  const toast = el('toast');
  if (toast && typeof toast.showPopover === 'function') {
    try {
      if (toast.matches(':popover-open')) {
        toast.hidePopover();
        toast.showPopover();
      }
    } catch { /* ignore */ }
  }
  if (focusTarget && typeof focusTarget.focus === 'function') {
    focusTarget.focus();
  }
}

export async function closeModal(id) {
  const dialog = el(id);
  if (!dialog || !dialog.open || dialog.hasAttribute('data-closing')) return;
  if (id === 'screenshotModal') {
    state.shotRunId += 1;
    state.shotBusy = false;
  }
  if (!supportsTopLayerExit() && !isReducedMotion()) {
    dialog.setAttribute('data-closing', '');
    const animations = typeof dialog.getAnimations === 'function' ? dialog.getAnimations({ subtree: true }) : [];
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 320)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  if (dialog.open) dialog.close();
  restoreModalFocus(dialog);
}

export function wireNativeModals() {
  const hasNativeClosedBy = 'closedBy' in HTMLDialogElement.prototype;
  document.querySelectorAll('dialog.native-modal').forEach((dialog) => {
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeModal(dialog.id);
    });
    dialog.addEventListener('close', () => {
      dialog.removeAttribute('data-closing');
      if (dialog.id === 'screenshotModal') {
        state.shotRunId += 1;
        state.shotBusy = false;
      }
      restoreModalFocus(dialog);
    });
    if (!hasNativeClosedBy && dialog.getAttribute('closedby') === 'any') {
      const isOutsideCard = (e) => {
        const card = dialog.querySelector('.modal-card') || dialog;
        const r = card.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutsideCard(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutsideCard(e)) closeModal(dialog.id);
        pressedOutside = false;
      });
    }
  });
}
