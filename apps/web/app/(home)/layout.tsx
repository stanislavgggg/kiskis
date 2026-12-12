import type { ReactNode } from 'react';
import { PlayerShell } from '@/components/layout/player-shell';

/** Главная `/`: тот же каркас игрока (шапка, футер), но контент на всю ширину рамки. */
export default function HomeLayout({ children }: { children: ReactNode }) {
  return <PlayerShell wide>{children}</PlayerShell>;
}
