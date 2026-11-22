import QRCode from "qrcode";

/** Renders a QR code as a data: URL PNG, suitable for an <img> src or direct download. */
export async function generateQrCodeDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 512,
  });
}
