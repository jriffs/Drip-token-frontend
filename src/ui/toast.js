import iziToast from 'izitoast';
import 'izitoast/dist/css/iziToast.min.css';

iziToast.settings({
  position: 'topRight',
  theme: 'dark',
  class: 'drip-toast',
  backgroundColor: 'rgba(13,17,23,0.92)',
  titleColor: '#ffffff',
  messageColor: '#aab4c2',
  progressBar: true,
  progressBarColor: 'rgba(255,255,255,0.35)',
  transitionIn: 'fadeInDown',
  transitionOut: 'fadeOutRight',
  layout: 2,
  maxWidth: 420,
  closeOnEscape: true,
  resetOnHover: true,
});

const base = (type, title, message, extra = {}) =>
  iziToast[type]({
    title,
    message,
    class: `drip-toast drip-toast--${type}`,
    timeout: 6000,
    ...extra,
  });

export const toast = {
  success: (title, message, extra) => base('success', title, message, extra),
  error: (title, message, extra) => base('error', title, message, { timeout: 9000, ...extra }),
  warning: (title, message, extra) => base('warning', title, message, extra),
  info: (title, message, extra) => base('info', title, message, extra),

  /** Persistent toast for in-flight work. Returns { update, close }. */
  pending(title, message) {
    let el = null;
    const show = (t, m) => {
      const prev = el;
      iziToast.show({
        title: t,
        message: m,
        class: 'drip-toast drip-toast--pending',
        timeout: false,
        progressBar: false,
        close: false,
        icon: 'drip-spinner',
        position: 'topRight',
        transitionIn: prev ? 'fadeIn' : 'fadeInDown',
        onOpening: (_i, toastEl) => { el = toastEl; },
      });
      if (prev) iziToast.hide({ transitionOut: 'fadeOut' }, prev);
    };
    show(title, message);
    return {
      update: show,
      close() { if (el) iziToast.hide({ transitionOut: 'fadeOut' }, el); el = null; },
    };
  },
};

export const linkHtml = (href, label) =>
  `<a class="toast-link" href="${href}" target="_blank" rel="noopener noreferrer">${label} &#8599;</a>`;
