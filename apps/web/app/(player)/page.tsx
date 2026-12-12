import { Hero } from '@/components/landing/hero';
import { HowItWorks } from '@/components/landing/how-it-works';

export default function HomePage() {
  return (
    <div className="flex flex-col gap-12" data-testid="landing">
      <Hero />
      <HowItWorks />
    </div>
  );
}
