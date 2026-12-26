export interface PresetDishImage {
  label: string;
  url: string;
}

export const DEFAULT_DISH_IMAGE_URL = '/src/assets/images/dish_indian_thali_1798138214784.jpg';

export const PRESET_DISH_IMAGES: PresetDishImage[] = [
  { label: 'Curry Thali', url: '/src/assets/images/dish_indian_thali_1798138214784.jpg' },
  { label: 'Wood-Fired Pizza', url: '/src/assets/images/dish_margherita_pizza_1798138218892.jpg' },
  { label: 'Ramen Bowl', url: '/src/assets/images/dish_ramen_bowl_1798138217281.jpg' },
  { label: 'Artisan Burger', url: '/src/assets/images/dish_artisan_burger_1798138218956.jpg' },
  { label: 'Sushi Platter', url: '/src/assets/images/dish_sushi_platter_1798138217729.jpg' },
  { label: 'Feast Table', url: '/src/assets/images/hero_food_table_1798138216061.jpg' },
];

const SAFE_LOCAL_PREFIXES = ['/src/assets/images/', '/assets/', '/uploads/'];

export function sanitizeMenuImageUrl(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.includes('..') || trimmed.includes('\\')) return null;
    const isSafePrefix = SAFE_LOCAL_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
    if (!isSafePrefix) return null;
    return /^[a-zA-Z0-9/_.,%-]+$/.test(trimmed) ? trimmed : null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isValidImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  return false;
}
