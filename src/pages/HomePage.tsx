import React, { useEffect, useRef } from 'react';
import { HeroSection } from '../sections/HeroSection';
import { AboutSection } from '../sections/AboutSection';
import { AchievementsSection } from '../sections/AchievementsSection';
import { ContactSection } from '../sections/ContactSection';
import { CommunitySection } from '../sections/CommunitySection';
import { GamesSection } from '../sections/GamesSection';
import { FaqPage } from './FaqPage';
import { useAppStore } from '../store/appStore';
import type { HomeSectionId } from '../types';

const SECTION_IDS: HomeSectionId[] = ['home', 'about', 'achievements', 'faq', 'community', 'games', 'contact'];

export const HomePage: React.FC = () => {
  const { setActiveSection, siteConfig } = useAppStore();
  const lastActiveRef = useRef<HomeSectionId | null>(null);

  useEffect(() => {
    let rafId = 0;

    const computeActive = () => {
      rafId = 0;
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      const vh = window.innerHeight || 800;
      const docH = document.documentElement.scrollHeight || 0;

      let next: HomeSectionId = 'home';

      if (scrollY < 40) {
        next = 'home';
      } else if (scrollY + vh >= docH - 28) {
        next = 'contact';
      } else {
        // Anchor line at 38% from top of viewport works accurately for both very tall (3D runway) and short sections
        const anchor = vh * 0.38;
        for (let i = 0; i < SECTION_IDS.length; i += 1) {
          const id = SECTION_IDS[i];
          const el = document.getElementById(id);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.top <= anchor) {
            next = id;
          }
        }
      }

      if (lastActiveRef.current !== next) {
        lastActiveRef.current = next;
        setActiveSection(next);
      }
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(computeActive);
      }
    };

    computeActive();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [setActiveSection]);

  return (
    <>
      <HeroSection />
      <AboutSection />
      <AchievementsSection />
      <FaqPage />
      <CommunitySection />
      {siteConfig.simEnabled && <GamesSection />}
      <ContactSection />
    </>
  );
};
