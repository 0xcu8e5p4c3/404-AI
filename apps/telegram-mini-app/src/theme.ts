// Warna identitas per nomor meja 1-15 — konsisten di kantor, chip chat,
// avatar, dan daftar pekerja (berdasarkan desk_slot pekerja asli).
export const SLOT_COLORS = [
  '#22d3ee', '#a78bfa', '#f472b6', '#fbbf24', '#34d399',
  '#60a5fa', '#fb923c', '#f87171', '#2dd4bf', '#e879f9',
  '#a3e635', '#38bdf8', '#facc15', '#818cf8', '#fb7185',
]

export const SKIN_COLORS = ['#f2c9a0', '#e0ac82', '#c68863', '#f7d7b5', '#a9714b']
export const HAIR_COLORS = ['#2b2118', '#4a3220', '#14100d', '#6b4a2f', '#3a3f4a', '#7c4a2d']

const slotIndex = (slot?: number | null) =>
  slot && slot >= 1 && slot <= 15 ? slot - 1 : 0

export const slotColor = (slot?: number | null) => SLOT_COLORS[slotIndex(slot)]
export const skinColor = (slot?: number | null) => SKIN_COLORS[slotIndex(slot) % SKIN_COLORS.length]
export const hairColor = (slot?: number | null) => HAIR_COLORS[slotIndex(slot) % HAIR_COLORS.length]
