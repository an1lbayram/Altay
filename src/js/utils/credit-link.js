// On touch screens the footer "<Created by an1lbayram/>" button plays its
// hover animation while it is on screen.
export function initCreditLinks(root = document) {
  if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return;
  if (!window.matchMedia || !window.matchMedia('(hover: none)').matches) return;
  const els = root.querySelectorAll('.credit-btn[data-credit-live]');
  if (!els.length) return;
  const observer = new window.IntersectionObserver((entries) => {
    entries.forEach((entry) => entry.target.classList.toggle('is-live', entry.isIntersecting));
  }, { threshold: 0.6 });
  els.forEach((el) => observer.observe(el));
}
