import { Hero } from '@/components/landing/hero';
import { LandingTournaments } from '@/components/landing/landing-tournaments';
import { HowItWorks } from '@/components/landing/how-it-works';

export default function HomePage() {
  return (
    <div data-testid="landing">
      <Hero />
      <LandingTournaments />
      <HowItWorks />
    </div>
  );
}
