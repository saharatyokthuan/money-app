import {
  Bot, Car, CircleEllipsis, Clapperboard, Coffee, HandCoins, HeartPulse, PiggyBank, Receipt, ShoppingBag, Tag, TrendingUp, Users, Utensils, Wallet,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  utensils: Utensils,
  coffee: Coffee,
  car: Car,
  "shopping-bag": ShoppingBag,
  receipt: Receipt,
  clapperboard: Clapperboard,
  "heart-pulse": HeartPulse,
  "hand-coins": HandCoins,
  bot: Bot,
  users: Users,
  tag: Tag,
  "circle-ellipsis": CircleEllipsis,
  wallet: Wallet,
  "trending-up": TrendingUp,
  "piggy-bank": PiggyBank,
};

export function CategoryIcon({ name, className }: { name: string | null; className?: string }) {
  const Icon = (name && ICONS[name]) || CircleEllipsis;
  return <Icon className={className} aria-hidden />;
}
