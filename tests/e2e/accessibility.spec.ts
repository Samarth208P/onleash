import { expect, test, type Page } from '@playwright/test';

const routes = ['/', '/platform', '/demo', '/guide', '/platform/organizations', '/setup'] as const;

type AuditResult = {
  lang: string;
  title: string;
  h1Count: number;
  hasMainTarget: boolean;
  duplicateIds: string[];
  imagesMissingAlt: string[];
  unlabelledControls: string[];
  activeAnimations: string[];
};

async function auditPage(page: Page): Promise<AuditResult> {
  return page.evaluate(() => {
    const isVisible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)
        return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const idCounts = new Map<string, number>();
    for (const el of document.querySelectorAll('[id]')) {
      const id = el.id.trim();
      if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
    const duplicateIds = [...idCounts.entries()].filter(([, count]) => count > 1).map(([id]) => id);

    const imagesMissingAlt = [...document.querySelectorAll('img')]
      .filter((img) => isVisible(img) && !img.hasAttribute('alt'))
      .map((img) => img.getAttribute('src') ?? '<img without src>');

    const accessibleName = (el: Element) => {
      const aria = el.getAttribute('aria-label')?.trim();
      if (aria) return aria;
      const labelledBy = el.getAttribute('aria-labelledby')?.trim();
      if (labelledBy) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
          .join(' ')
          .trim();
        if (text) return text;
      }
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      ) {
        if (el.labels?.length) {
          const text = [...el.labels]
            .map((l) => l.textContent?.trim() ?? '')
            .join(' ')
            .trim();
          if (text) return text;
        }
        if (el instanceof HTMLInputElement && (el.type === 'submit' || el.type === 'button')) {
          if (el.value.trim()) return el.value.trim();
        }
      }
      const title = el.getAttribute('title')?.trim();
      if (title) return title;
      const innerImgAlt = [...el.querySelectorAll('img')]
        .map((img) => img.getAttribute('alt')?.trim() ?? '')
        .find(Boolean);
      if (innerImgAlt) return innerImgAlt;
      return el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    };

    const unlabelledControls = [
      ...document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea'),
    ]
      .filter((el) => isVisible(el) && !el.closest('[aria-hidden="true"]'))
      .filter((el) => !accessibleName(el))
      .map((el) => el.outerHTML.slice(0, 120));

    const activeAnimations = [...document.querySelectorAll('*')]
      .filter((el) => {
        const name = getComputedStyle(el).animationName;
        return name && name !== 'none';
      })
      .map((el) => `${el.tagName.toLowerCase()}:${getComputedStyle(el).animationName}`);

    return {
      lang: document.documentElement.lang,
      title: document.title.trim(),
      h1Count: [...document.querySelectorAll('h1')].filter(isVisible).length,
      hasMainTarget: !!document.getElementById('main'),
      duplicateIds,
      imagesMissingAlt,
      unlabelledControls,
      activeAnimations,
    };
  });
}

test(
  'passes focus, label, structure and reduced-motion checks across core routes',
  { tag: '@accessibility' },
  async ({ page }) => {
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      const result = await auditPage(page);

      expect(result.lang, `${route} html lang`).toBe('en');
      expect(result.title.length, `${route} title`).toBeGreaterThan(0);
      expect(result.h1Count, `${route} visible h1 count`).toBe(1);
      expect(result.hasMainTarget, `${route} #main target`).toBe(true);
      expect(result.duplicateIds, `${route} duplicate IDs`).toEqual([]);
      expect(result.imagesMissingAlt, `${route} images missing alt`).toEqual([]);
      expect(result.unlabelledControls, `${route} unlabelled controls`).toEqual([]);
      expect(result.activeAnimations, `${route} active animations under reducedMotion`).toEqual([]);

      // Verify skip link exists, receives focus on first Tab, and shows a visible focus ring.
      const skip = page.locator('a.skip[href="#main"]');
      await expect(skip, `${route} skip link`).toHaveCount(1);
      await page.keyboard.press('Tab');
      await expect(skip, `${route} skip link focused`).toBeFocused();
      const outline = await skip.evaluate((el) => {
        const style = getComputedStyle(el);
        return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
      });
      expect(outline.style, `${route} focus outline style`).not.toBe('none');
      expect(outline.width, `${route} focus outline width`).toBeGreaterThanOrEqual(2);
    }

    // Verify decision states on /demo carry non-color tone attributes and explicit text labels.
    await page.goto('/demo');
    await page.waitForLoadState('networkidle');
    const states = page.locator('.scope-state[data-tone]');
    const stateCount = await states.count();
    expect(stateCount, '/demo state badges').toBeGreaterThan(0);
    for (let i = 0; i < stateCount; i++) {
      const badge = states.nth(i);
      await expect(badge).toHaveAttribute('data-tone', /^(ok|wait|busy|blocked|neutral)$/);
      expect((await badge.innerText()).trim().length).toBeGreaterThan(0);
    }

    // Verify owner onboarding stays free of server integration snippets while keeping developer/guide routes reachable.
    await page.goto('/platform');
    await page.waitForLoadState('networkidle');
    expect(await page.textContent('body')).not.toContain('LEASH_ORGANIZATION_KEY');
    await expect(page.locator('a[href="/guide"]').first()).toBeAttached();
    await page.goto('/guide');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('a[href="/platform/organizations"]').first()).toBeAttached();
  },
);
