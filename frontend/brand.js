export const LOGO_SRC = "/frontend/assets/logo.jpeg";

export function navBrandHtml() {
  return `
    <button type="button" id="nav-home-logo" class="nav-brand-btn">
      <img src="${LOGO_SRC}" alt="BleMap" width="40" height="40" />
      <span>BleMap</span>
    </button>
  `;
}
