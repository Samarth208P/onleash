'use client';
import { useEffect } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { Draggable } from 'gsap/Draggable';
import { InertiaPlugin } from 'gsap/InertiaPlugin';

gsap.registerPlugin(ScrollTrigger, SplitText, Draggable, InertiaPlugin);

const q = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T>(s));

/**
 * The home page's motion: the hero entrance, scroll-linked drift, throwable stickers, masked
 * heading reveals, card parallax and tile rows that speed up with the scroll. Nothing runs when the
 * visitor prefers reduced motion; the page is complete without it.
 */
export function HomeMotion() {
  useEffect(() => {
    const mm = gsap.matchMedia();
    mm.add(
      {
        motion: '(prefers-reduced-motion: no-preference)',
        fine: '(pointer: fine)',
      },
      (ctx) => {
        const { motion, fine } = ctx.conditions as { motion: boolean; fine: boolean };
        if (!motion) return;
        const hero = document.querySelector<HTMLElement>('.h-hero')!;

        // Hero entrance: words rise out of their masks, the art pops in, then the copy.
        const words = q('.h-hero .w > span'),
          objs = q('.h-hero .h-obj'),
          foot = q('.h-hero .h-foot > *');
        gsap.set([...words, ...objs, ...foot], { visibility: 'visible' });
        gsap
          .timeline({ defaults: { ease: 'expo.out' } })
          .from(words, { yPercent: 115, duration: 1.3, stagger: 0.07 })
          // Explicit end values: a reverted Draggable can leave a stale inline transform behind.
          .fromTo(
            objs,
            { scale: 0, rotation: (i) => (i % 2 ? 40 : -40) },
            { scale: 1, rotation: 0, duration: 1.2, ease: 'back.out(1.6)', stagger: 0.09 },
            0.25,
          )
          .fromTo(
            foot,
            { y: 30, autoAlpha: 0 },
            { y: 0, autoAlpha: 1, duration: 1, stagger: 0.08 },
            0.55,
          );

        // Scrolling away pulls the headline lines apart and lifts the art at different speeds.
        const away = { trigger: hero, start: 'top top', end: 'bottom top', scrub: 0.6 };
        gsap.to('.h-hero .l1', { xPercent: -14, scrollTrigger: away });
        gsap.to('.h-hero .l3', { xPercent: 14, scrollTrigger: away });
        gsap.to('.h-hero .o-leash', { rotation: 14, scale: 1.18, scrollTrigger: away });
        gsap.to('.h-hero .h-title', { yPercent: 22, scrollTrigger: away });
        gsap.to('.h-hero .o-pass', { yPercent: -60, rotation: 8, scrollTrigger: away });

        // Idle life: the art breathes slightly while the visitor reads.
        const idle = q('.h-hero .h-drag img').map((img, i) =>
          gsap.to(img, {
            y: -8 - i * 3,
            rotation: i % 2 ? 4 : -4,
            duration: 2.4 + i * 0.4,
            ease: 'sine.inOut',
            yoyo: true,
            repeat: -1,
          }),
        );
        // Nothing off screen keeps animating while the visitor reads further down.
        ScrollTrigger.create({
          trigger: hero,
          start: 'top bottom',
          end: 'bottom top',
          onToggle: (self) => idle.forEach((tween) => tween.paused(!self.isActive)),
        });

        // On a mouse or trackpad, the stickers can be picked up and thrown inside the hero.
        if (fine)
          Draggable.create('.h-hero .h-drag', {
            type: 'x,y',
            bounds: hero,
            inertia: true,
            zIndexBoost: true,
            edgeResistance: 0.75,
            onPress() {
              gsap.to(this.target, { scale: 1.1, duration: 0.3, ease: 'back.out(3)' });
            },
            onRelease() {
              gsap.to(this.target, { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.5)' });
            },
          });

        // Headings rise line by line out of a mask as they come into view.
        q('.home .split').forEach((el) =>
          SplitText.create(el, {
            type: 'lines',
            mask: 'lines',
            autoSplit: true,
            onSplit: (self) =>
              gsap.from(self.lines, {
                yPercent: 110,
                duration: 1.2,
                stagger: 0.1,
                ease: 'expo.out',
                scrollTrigger: { trigger: el, start: 'top 85%', once: true },
              }),
          }),
        );

        // Feature cards open from a rounded inset and their art drifts against the scroll.
        q('.h-card').forEach((card) => {
          gsap.fromTo(
            card,
            { clipPath: 'inset(7% 5% 7% 5% round 64px)' },
            {
              clipPath: 'inset(0% 0% 0% 0% round 0px)',
              ease: 'none',
              scrollTrigger: { trigger: card, start: 'top bottom', end: 'top 35%', scrub: 0.5 },
            },
          );
          gsap.fromTo(
            card.querySelector('.h-art'),
            { yPercent: -7 },
            {
              yPercent: 7,
              ease: 'none',
              scrollTrigger: { trigger: card, start: 'top bottom', end: 'bottom top', scrub: true },
            },
          );
          q('.f-art', card).forEach((art, i) =>
            gsap.fromTo(
              art,
              { yPercent: 18 + i * 10, rotation: '-=10' },
              {
                yPercent: -18 - i * 10,
                rotation: '+=20',
                ease: 'none',
                scrollTrigger: {
                  trigger: card,
                  start: 'top bottom',
                  end: 'bottom top',
                  scrub: true,
                },
              },
            ),
          );
          gsap.from(q('.mock-row, .mock-btn, .mock-toast, .mock-title, .mock-eyebrow', card), {
            x: -24,
            autoAlpha: 0,
            duration: 0.8,
            stagger: 0.07,
            ease: 'expo.out',
            scrollTrigger: { trigger: card, start: 'top 60%', once: true },
          });
        });

        // Tile rows run continuously, faster while scrolling, and turn with the scroll direction.
        let velocity = 0,
          direction = 1;
        const scroll = ScrollTrigger.create({
          onUpdate: (self) => {
            velocity = Math.min(Math.abs(self.getVelocity()) / 220, 9);
            direction = self.direction;
          },
        });
        const rows = q('.h-row').map((row) => ({
          track: row.querySelector<HTMLElement>('.h-track')!,
          dir: Number(row.dataset.dir),
          x: 0,
          view: ScrollTrigger.create({ trigger: row, start: 'top bottom', end: 'bottom top' }),
        }));
        const wrap = gsap.utils.wrap(-50, 0);
        function tick(_: number, dt: number) {
          velocity *= 0.92;
          for (const r of rows) {
            if (!r.view.isActive) continue;
            r.x = wrap(r.x + r.dir * direction * (0.0016 + velocity * 0.004) * dt);
            gsap.set(r.track, { xPercent: r.x });
          }
        }
        gsap.ticker.add(tick);

        // Audience cards rise in one after another; the closing art floats with the scroll.
        gsap.from('.h-side', {
          y: 80,
          autoAlpha: 0,
          rotation: (i) => (i - 1) * 3,
          duration: 1.1,
          stagger: 0.12,
          ease: 'expo.out',
          scrollTrigger: { trigger: '.h-side-grid', start: 'top 80%', once: true },
        });
        q('.c-art').forEach((art, i) =>
          gsap.fromTo(
            art,
            { yPercent: 40, rotation: i ? 20 : -30 },
            {
              yPercent: -40,
              rotation: i ? -6 : 4,
              ease: 'none',
              scrollTrigger: {
                trigger: '.h-close',
                start: 'top bottom',
                end: 'bottom top',
                scrub: true,
              },
            },
          ),
        );

        return () => {
          gsap.ticker.remove(tick);
          scroll.kill();
        };
      },
    );
    return () => mm.revert();
  }, []);
  return null;
}
