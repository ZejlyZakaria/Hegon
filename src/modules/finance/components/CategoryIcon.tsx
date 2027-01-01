import { House, ShoppingBasket, Utensils, TrainFront, Shirt, HeartPulse, Repeat2, Clapperboard, Plane, GraduationCap, Receipt, Ellipsis } from "lucide-react";

export const FINANCE_CATEGORIES = {
  housing: { label: "Housing", color: "#7450E8", Icon: House },
  groceries: { label: "Groceries", color: "#39862E", Icon: ShoppingBasket },
  food: { label: "Food & Drinks", color: "#D56D20", Icon: Utensils },
  transport: { label: "Transport", color: "#347CE0", Icon: TrainFront },
  shopping: { label: "Shopping", color: "#DF388E", Icon: Shirt },
  health: { label: "Health", color: "#D83D55", Icon: HeartPulse },
  subscriptions: { label: "Subscriptions", color: "#216D58", Icon: Repeat2 },
  entertainment: { label: "Entertainment", color: "#A76A12", Icon: Clapperboard },
  travel: { label: "Travel", color: "#008C95", Icon: Plane },
  education: { label: "Education", color: "#9B4D2D", Icon: GraduationCap },
  bills: { label: "Bills", color: "#596D8D", Icon: Receipt },
  other: { label: "Other", color: "#626773", Icon: Ellipsis },
} as const;

export function CategoryIcon({ category, size = "standard" }: { category?: string | null; size?: "compact" | "standard" }) {
  const known = category && Object.hasOwn(FINANCE_CATEGORIES, category)
    ? FINANCE_CATEGORIES[category as keyof typeof FINANCE_CATEGORIES] : undefined;
  const { Icon, color } = known ?? FINANCE_CATEGORIES.other;
  return <span role="img" aria-label={known?.label ?? "Uncategorized"} style={{ backgroundColor: color }}
    className={"grid shrink-0 place-items-center rounded-tile text-white " + (size === "compact" ? "size-10" : "size-11")}>
    <Icon className={size === "compact" ? "size-4" : "size-5"} aria-hidden="true" />
  </span>;
}
