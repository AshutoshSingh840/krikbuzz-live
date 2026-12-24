import { useCallback, useState } from 'react';
import { photoKey, read } from '../lib/storage';

const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_URL = 100_000;
const SIDE = 160;

type Photo = { owner: string | null; url: string | null; status: string; error: boolean };

function load(owner: string | null): Photo {
  const saved = owner ? read<unknown>(photoKey(owner), null) : null;
  const url = typeof saved === 'string' && saved.length < MAX_URL && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(saved) ? saved : null;
  return { owner, url, status: '', error: false };
}

async function resize(file: File) {
  const input = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = input;
  await image.decode();
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  if (!side) throw new Error('Invalid image');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = '#fffdf9';
  ctx.fillRect(0, 0, SIDE, SIDE);
  ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, SIDE, SIDE);
  const url = canvas.toDataURL('image/jpeg', 0.82);
  if (!url.startsWith('data:image/jpeg;base64,') || url.length >= MAX_URL) throw new Error('Could not resize image');
  return url;
}

export function useProfilePhoto(owner: string | null) {
  const [photo, setPhoto] = useState<Photo>(() => load(owner));
  const [busy, setBusy] = useState(false);
  const current = photo.owner === owner ? photo : load(owner);
  if (current !== photo) setPhoto(current);

  const choose = useCallback(async (file: File | undefined) => {
    if (!owner || !file || busy) return;
    if (!TYPES.has(file.type) || file.size > MAX_BYTES) {
      setPhoto((p) => (p.owner === owner ? { ...p, status: 'Choose a JPG, PNG or WebP up to 5 MB.', error: true } : p));
      return;
    }
    setBusy(true);
    try {
      let url: string;
      try { url = await resize(file); } catch { throw new Error('Could not open that photo. Try another image.'); }
      try { localStorage.setItem(photoKey(owner), JSON.stringify(url)); } catch { throw new Error('Could not save the photo in this browser.'); }
      setPhoto((p) => (p.owner === owner ? { owner, url, status: 'Profile picture updated.', error: false } : p));
    } catch (err) {
      setPhoto((p) => (p.owner === owner ? { ...p, status: (err as Error).message, error: true } : p));
    } finally {
      setBusy(false);
    }
  }, [busy, owner]);

  const remove = useCallback(() => {
    if (!owner) return false;
    try { localStorage.removeItem(photoKey(owner)); } catch {
      setPhoto((p) => ({ ...p, status: 'Could not remove the photo in this browser.', error: true }));
      return false;
    }
    setPhoto({ owner, url: null, status: 'Profile picture removed.', error: false });
    return true;
  }, [owner]);

  return { url: current.url, status: current.status, error: current.error, busy, choose, remove };
}
