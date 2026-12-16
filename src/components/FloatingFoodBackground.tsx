import React from 'react';
import {
  Utensils,
  ChefHat,
  Coffee,
  Leaf,
  Apple,
  Pizza,
  Wheat,
  Carrot,
  Salad,
  Soup,
  Egg,
  Sparkles,
  LucideIcon,
} from 'lucide-react';

interface FloatingIconConfig {
  id: string;
  icon: LucideIcon;
  top: string;
  left?: string;
  right?: string;
  size: number;
  colorClass: string;
  animationClass: string;
  delayStyle: string;
  rotation: string;
}

const FLOATING_ICONS: FloatingIconConfig[] = [
  {
    id: '1',
    icon: Leaf,
    top: '4%',
    left: '3%',
    size: 38,
    colorClass: 'text-orange-500/10 dark:text-orange-400/8',
    animationClass: 'animate-float-slow',
    delayStyle: '0s',
    rotation: '-12deg',
  },
  {
    id: '2',
    icon: Utensils,
    top: '7%',
    right: '4%',
    size: 42,
    colorClass: 'text-orange-500/12 dark:text-orange-400/10',
    animationClass: 'animate-float-medium',
    delayStyle: '-2.5s',
    rotation: '18deg',
  },
  {
    id: '3',
    icon: Coffee,
    top: '20%',
    left: '8%',
    size: 32,
    colorClass: 'text-amber-500/10 dark:text-amber-400/8',
    animationClass: 'animate-float-drift',
    delayStyle: '-1s',
    rotation: '-8deg',
  },
  {
    id: '4',
    icon: ChefHat,
    top: '24%',
    right: '10%',
    size: 46,
    colorClass: 'text-orange-600/10 dark:text-orange-400/8',
    animationClass: 'animate-float-slow',
    delayStyle: '-4s',
    rotation: '14deg',
  },
  {
    id: '5',
    icon: Apple,
    top: '42%',
    left: '2%',
    size: 36,
    colorClass: 'text-rose-500/10 dark:text-rose-400/8',
    animationClass: 'animate-float-medium',
    delayStyle: '-3s',
    rotation: '6deg',
  },
  {
    id: '6',
    icon: Soup,
    top: '48%',
    right: '3%',
    size: 44,
    colorClass: 'text-amber-500/12 dark:text-amber-400/9',
    animationClass: 'animate-float-drift',
    delayStyle: '-5s',
    rotation: '-15deg',
  },
  {
    id: '7',
    icon: Wheat,
    top: '64%',
    left: '6%',
    size: 38,
    colorClass: 'text-yellow-600/10 dark:text-yellow-400/8',
    animationClass: 'animate-float-slow',
    delayStyle: '-2s',
    rotation: '-20deg',
  },
  {
    id: '8',
    icon: Carrot,
    top: '68%',
    right: '7%',
    size: 36,
    colorClass: 'text-orange-500/10 dark:text-orange-400/8',
    animationClass: 'animate-float-medium',
    delayStyle: '-6s',
    rotation: '22deg',
  },
  {
    id: '9',
    icon: Salad,
    top: '84%',
    left: '12%',
    size: 40,
    colorClass: 'text-emerald-500/10 dark:text-emerald-400/8',
    animationClass: 'animate-float-drift',
    delayStyle: '-3.5s',
    rotation: '-10deg',
  },
  {
    id: '10',
    icon: Pizza,
    top: '88%',
    right: '12%',
    size: 42,
    colorClass: 'text-orange-500/12 dark:text-orange-400/10',
    animationClass: 'animate-float-slow',
    delayStyle: '-1.5s',
    rotation: '15deg',
  },
  {
    id: '11',
    icon: Egg,
    top: '35%',
    right: '20%',
    size: 28,
    colorClass: 'text-amber-500/8 dark:text-amber-400/7',
    animationClass: 'animate-float-medium',
    delayStyle: '-4.5s',
    rotation: '-5deg',
  },
  {
    id: '12',
    icon: Sparkles,
    top: '55%',
    left: '18%',
    size: 26,
    colorClass: 'text-orange-500/10 dark:text-orange-400/8',
    animationClass: 'animate-float-drift',
    delayStyle: '-2.8s',
    rotation: '10deg',
  },
];

export const FloatingFoodBackground: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden z-0 select-none"
    >
      {FLOATING_ICONS.map((item) => {
        const IconComponent = item.icon;
        return (
          <div
            key={item.id}
            className={`absolute ${item.colorClass} ${item.animationClass}`}
            style={{
              top: item.top,
              left: item.left,
              right: item.right,
              animationDelay: item.delayStyle,
              transform: `rotate(${item.rotation})`,
            }}
          >
            <IconComponent size={item.size} />
          </div>
        );
      })}
    </div>
  );
};
