import { API_BASE_URL, apiRequest } from '../services/apiClient';

export const MAX_AVATAR_FILE_MB = 2;
const OUTPUT_SIZE = 256; // px, square

function resizeToSquareJpeg(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const sx = (img.width - side) / 2;
      const sy = (img.height - side) / 2;
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, side, side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      URL.revokeObjectURL(objectUrl);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not process image.'))),
        'image/jpeg',
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Selected file is not a valid image.'));
    };
    img.src = objectUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode avatar image.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read avatar image.'));
    reader.readAsDataURL(blob);
  });
}

export function resolveAvatarUrl(avatarUrl) {
  if (!avatarUrl || typeof avatarUrl !== 'string') return null;
  const trimmed = avatarUrl.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `${API_BASE_URL}${trimmed}`;
  }
  return trimmed;
}

export function validateAvatarFile(file) {
  if (!file) return 'No file selected.';
  if (!file.type || !file.type.startsWith('image/')) {
    return 'Please choose an image file (JPG, PNG, WebP, or GIF).';
  }
  if (file.size > MAX_AVATAR_FILE_MB * 1024 * 1024) {
    return `Image must be smaller than ${MAX_AVATAR_FILE_MB} MB.`;
  }
  return '';
}

export async function uploadProfileAvatar(userId, file) {
  if (!userId || !file) throw new Error('User and image file are required.');
  const validationErr = validateAvatarFile(file);
  if (validationErr) throw new Error(validationErr);

  const blob = await resizeToSquareJpeg(file);
  const imageBase64 = await blobToDataUrl(blob);

  const response = await apiRequest('/auth/me/avatar', {
    method: 'POST',
    body: JSON.stringify({ image_base64: imageBase64 }),
  });

  if (!response?.avatar_url) {
    throw new Error('Backend did not return an avatar URL.');
  }

  return response.avatar_url;
}

export async function removeProfileAvatar(userId) {
  if (!userId) throw new Error('User ID is required.');
  await apiRequest('/auth/me/avatar', {
    method: 'DELETE',
  });
}
