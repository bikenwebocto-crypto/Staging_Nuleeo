// Three-step screenshot upload for feature requests, mirroring
// uploadPropertyPhoto.ts.

import { apiRequest } from "./queryClient";
import { downscaleImage } from "./downscaleImage";

export const ALLOWED_SCREENSHOT_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;

export async function uploadTicketScreenshot(file: File): Promise<string> {
  const upload = await downscaleImage(file);

  const presignRes = await apiRequest("POST", "/api/tickets/screenshot/upload-url", {
    contentType: upload.type,
  });
  const { uploadUrl, objectPath } = (await presignRes.json()) as {
    uploadUrl: string;
    objectPath: string;
  };

  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": upload.type },
    body: upload,
  });
  if (!putRes.ok) {
    const text = (await putRes.text()) || putRes.statusText;
    throw new Error(`Upload failed: ${text}`);
  }

  const finalizeRes = await apiRequest("POST", "/api/tickets/screenshot/finalize", { objectPath });
  const { screenshotUrl } = (await finalizeRes.json()) as { screenshotUrl: string };
  return screenshotUrl;
}
