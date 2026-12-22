/** Shared by the canvases and, as custom properties, by app.css. */
export const COLORS = {
  ink: '#0d141c',
  panel: '#131c26',
  route: '#a8ff35',
  target: '#ffe600',
  near: '#25c7bb',
  other: '#ffffff',
} as const;

export const SIGN_FONT = '"Karantina", "Rubik Variable", sans-serif';
export const UI_FONT = '"Rubik Variable", sans-serif';

const EMOJI: Record<string, string> = {
  בשר: '🥩', דגים: '🐟', גבינות: '🧀', מאפים: '🥖', תבלינים: '🌶️', פיצוחים: '🥜', ירקות: '🥬', פירות: '🍎',
  'פירות וירקות': '🍅', ממתקים: '🍬', משקאות: '🍷', מיצים: '🧃', קפה: '☕', 'בית קפה': '☕', מסעדה: '🍽️', סופרמרקט: '🛒',
  מעדנייה: '🥓', חמוצים: '🫒', קטניות: '🫘', ביצים: '🥚', מזווה: '🫙', פרחים: '💐', גלידה: '🍨', יודאיקה: '🕎',
  אופנה: '👕', תכשיטים: '💍', לבית: '🧺', קרמיקה: '🏺', חיות: '🐾', טבע: '🌿', שירותים: '💈',
};
export const categoryEmoji = (category: string): string => EMOJI[category] ?? '🏪';

export function shade(color: string, amount: number): string {
  const channel = (i: number) => {
    const v = parseInt(color.slice(i, i + 2), 16);
    return Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount);
  };
  return `rgb(${channel(1)}, ${channel(3)}, ${channel(5)})`;
}
