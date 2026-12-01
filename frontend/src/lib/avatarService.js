import { supabase } from './supabase';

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
  const path = `${userId}/avatar.jpg`;

  const { error: upErr } = await supabase.storage
    .from('avatars')
    .upload(path, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '3600' });
  if (upErr) throw upErr;

  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  return `${data.publicUrl}?v=${Date.now()}`;
}

export async function removeProfileAvatar(userId) {
  if (!userId) throw new Error('User ID is required.');
  const { error } = await supabase.storage.from('avatars').remove([`${userId}/avatar.jpg`]);
  if (error) throw error;
}
