import QRCode from "qrcode";

// Generate QR codes locally in the browser. No menu URL is sent to a third party.
window.QRMenuCode = {
  render(target, value, options = {}) {
    if (!target || typeof value !== "string" || !value) {
      return Promise.reject(new TypeError("A target image and non-empty URL are required"));
    }
    return QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 240,
      color: { dark: "#111827", light: "#ffffff" },
      ...options
    }).then(dataUrl => {
      target.src = dataUrl;
      return dataUrl;
    });
  }
};
