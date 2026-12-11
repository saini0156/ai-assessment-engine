const MAX_AVATAR_BYTES = 300 * 1024;
const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const DATA_URL_RE =
  /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;

export function validateAvatarInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:") return null;
    } catch {
      return "Enter a valid https:// image URL";
    }
    return "Enter a valid https:// image URL";
  }

  const match = DATA_URL_RE.exec(trimmed);
  if (match) {
    const base64Len = match[2].length;
    const approxBytes = Math.ceil((base64Len * 3) / 4);
    if (approxBytes > MAX_AVATAR_BYTES) {
      return "Avatar image must be 300 KB or smaller";
    }
    return null;
  }

  return "Avatar must be an https:// URL or PNG/JPEG/WebP/GIF image (up to 300 KB)";
}

export function readAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_MIME.has(file.type)) {
      reject(new Error("Please upload a PNG, JPEG, WebP, or GIF image."));
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      reject(new Error("Image must be 300 KB or smaller."));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const err = validateAvatarInput(result);
      if (err) reject(new Error(err));
      else resolve(result);
    };
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}
