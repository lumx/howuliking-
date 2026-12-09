const button = document.querySelector('[data-export-open]');
const fragment = window.location.hash;
if (button && /^#[A-Za-z0-9_-]{43}$/.test(fragment)) {
  button.setAttribute('href', button.getAttribute('href') + fragment);
}
