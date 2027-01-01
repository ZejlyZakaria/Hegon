// Exact seed labels only. Presentation metadata, never persisted or used in calculations.
export const DEMO_CATEGORY_LABELS = {
  "Maison Habitat - Monthly rent": "housing", "City Market - Groceries": "groceries",
  "Fresh Basket": "groceries", "Jardin Bio": "groceries", "Atelier Cafe": "food",
  "Bistro des Amis": "food", "Boulangerie Leon": "food", "Table du Marche": "food",
  "Metro Mobilite": "transport", "Maison Mode": "shopping", "Petite Maison": "shopping",
  "Pharmacie Centrale": "health", "Club Forme": "health",
  "Streambox - Subscription": "subscriptions", "Music Studio - Subscription": "subscriptions",
  "Cinema Lumiere": "entertainment", "Musee des Arts": "entertainment",
  "Rail Europe - Weekend trip": "travel", "Librairie du Parc": "education",
  "Fibre Connect - Internet": "bills", "Energie Locale": "bills", "Kiosque Central": "other",
  "Studio Horizon - Salary": null,
} as const;
export function demoCategory(memo: string, enabled: boolean) {
  return enabled && Object.hasOwn(DEMO_CATEGORY_LABELS, memo)
    ? DEMO_CATEGORY_LABELS[memo as keyof typeof DEMO_CATEGORY_LABELS] : null;
}
