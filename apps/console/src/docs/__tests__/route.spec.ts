import { describe, expect, it, mock } from 'bun:test';

import { DOCS_CHAPTER_LIST } from '@/docs/catalog';
import {
  buildChapterPath,
  handleChapterLinkClick,
  navigateToChapter,
  navigateToChapterHeading,
  parseChapterSlugFromPathname,
} from '@/docs/route';

interface HeadingElementFixture {
  readonly textContent: string | null;
  getBoundingClientRect(): { readonly top: number };
}

function installBrowserGlobal(name: 'window' | 'document', replacement: object) {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value: replacement });
  return {
    [Symbol.dispose]() {
      if (originalDescriptor === undefined) {
        Reflect.deleteProperty(globalThis, name);
      } else {
        Object.defineProperty(globalThis, name, originalDescriptor);
      }
    },
  };
}

function installDocsBrowser() {
  const navigationTarget = new EventTarget();
  const historyPushState = mock();
  const scrollTo = mock();
  const querySelectorAll = mock((): HeadingElementFixture[] => []);
  const headingPollCallbackList: Array<() => void> = [];
  const scheduleHeadingPoll = mock((callback: () => void) =>
    headingPollCallbackList.push(callback),
  );

  const windowFixture = installBrowserGlobal('window', {
    dispatchEvent: navigationTarget.dispatchEvent.bind(navigationTarget),
    history: { pushState: historyPushState },
    scrollTo,
    scrollY: 36,
    setTimeout: scheduleHeadingPoll,
  });
  const documentFixture = installBrowserGlobal('document', { querySelectorAll });

  return {
    headingPollCallbackList,
    historyPushState,
    navigationTarget,
    querySelectorAll,
    scheduleHeadingPoll,
    scrollTo,
    [Symbol.dispose]() {
      documentFixture[Symbol.dispose]();
      windowFixture[Symbol.dispose]();
    },
  };
}

type ChapterLinkClickEvent = Parameters<typeof handleChapterLinkClick>[0];
type ChapterClickOverrides = Partial<Omit<ChapterLinkClickEvent, 'preventDefault'>>;

function createChapterClick(clickOverrides: ChapterClickOverrides = {}) {
  const preventDefault = mock(() => undefined);
  const linkEvent: ChapterLinkClickEvent = {
    altKey: false,
    button: 0,
    ctrlKey: false,
    defaultPrevented: false,
    metaKey: false,
    shiftKey: false,
    ...clickOverrides,
    preventDefault,
  };

  return { linkEvent, preventDefault };
}

describe('parseChapterSlugFromPathname', () => {
  it('resolves the docs root to the contents view', () => {
    expect(parseChapterSlugFromPathname('/docs')).toBeNull();
    expect(parseChapterSlugFromPathname('/docs/')).toBeNull();
  });

  it('resolves known chapter paths to their slug', () => {
    expect(parseChapterSlugFromPathname('/docs/loop')).toBe('loop');
    expect(parseChapterSlugFromPathname('/docs/loop/')).toBe('loop');
  });

  it('resolves the canonical path of every catalog chapter', () => {
    for (const chapter of DOCS_CHAPTER_LIST) {
      expect(parseChapterSlugFromPathname(buildChapterPath(chapter.slug))).toBe(
        chapter.slug,
      );
    }
  });

  it('falls back to the contents view for unknown chapters', () => {
    expect(parseChapterSlugFromPathname('/docs/nonsense')).toBeNull();
    expect(parseChapterSlugFromPathname('/docs/loop/extra')).toBeNull();
    expect(parseChapterSlugFromPathname('/console/loop')).toBeNull();
  });
});

describe('buildChapterPath', () => {
  it('builds the contents and chapter paths', () => {
    expect(buildChapterPath(null)).toBe('/docs');
    expect(buildChapterPath('loop')).toBe('/docs/loop');
  });
});

describe('navigateToChapter', () => {
  it('updates the path, notifies listeners, and returns to the top', () => {
    using browserFixture = installDocsBrowser();
    const onNavigation = mock();
    browserFixture.navigationTarget.addEventListener('docs:navigation', onNavigation);

    navigateToChapter('loop');

    expect(browserFixture.historyPushState).toHaveBeenCalledWith(null, '', '/docs/loop');
    expect(onNavigation).toHaveBeenCalledTimes(1);
    expect(browserFixture.scrollTo).toHaveBeenCalledWith({ top: 0 });
  });
});

describe('handleChapterLinkClick', () => {
  it('intercepts an ordinary click and navigates to the contents', () => {
    using browserFixture = installDocsBrowser();
    const { linkEvent, preventDefault } = createChapterClick();

    handleChapterLinkClick(linkEvent, null);

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(browserFixture.historyPushState).toHaveBeenCalledWith(null, '', '/docs');
  });

  const browserHandledClickList: Array<[string, ChapterClickOverrides]> = [
    ['already-prevented', { defaultPrevented: true }],
    ['non-primary', { button: 1 }],
    ['Alt-modified', { altKey: true }],
    ['Control-modified', { ctrlKey: true }],
    ['Meta-modified', { metaKey: true }],
    ['Shift-modified', { shiftKey: true }],
  ];

  for (const [clickDescription, clickOverrides] of browserHandledClickList) {
    it(`leaves the ${clickDescription} click with the browser`, () => {
      using browserFixture = installDocsBrowser();
      const { linkEvent, preventDefault } = createChapterClick(clickOverrides);

      handleChapterLinkClick(linkEvent, 'loop');

      expect(preventDefault).not.toHaveBeenCalled();
      expect(browserFixture.historyPushState).not.toHaveBeenCalled();
    });
  }
});

describe('navigateToChapterHeading', () => {
  it('polls until the matching article heading appears, then scrolls to it', () => {
    using browserFixture = installDocsBrowser();
    browserFixture.querySelectorAll.mockReturnValueOnce([
      { textContent: null, getBoundingClientRect: () => ({ top: 0 }) },
      { textContent: 'Other heading', getBoundingClientRect: () => ({ top: 12 }) },
    ]);
    browserFixture.querySelectorAll.mockReturnValue([
      {
        textContent: '  Starting the loop  ',
        getBoundingClientRect: () => ({ top: 184 }),
      },
    ]);

    navigateToChapterHeading('loop', 'Starting the loop');

    expect(browserFixture.historyPushState).toHaveBeenCalledWith(null, '', '/docs/loop');
    expect(browserFixture.querySelectorAll).toHaveBeenCalledWith(
      'article h2, article h3',
    );
    expect(browserFixture.scrollTo.mock.calls).toEqual([[{ top: 0 }]]);
    browserFixture.headingPollCallbackList.shift()?.();

    expect(browserFixture.scrollTo.mock.calls).toEqual([[{ top: 0 }], [{ top: 124 }]]);
    expect(browserFixture.scheduleHeadingPoll).toHaveBeenCalledTimes(1);
  });

  it('stops polling when the chapter has no matching heading', () => {
    using browserFixture = installDocsBrowser();

    navigateToChapterHeading('loop', 'Missing heading');
    for (let attemptIndex = 0; attemptIndex < 40; attemptIndex += 1) {
      browserFixture.headingPollCallbackList.shift()?.();
    }

    expect(browserFixture.querySelectorAll).toHaveBeenCalledTimes(30);
    expect(browserFixture.headingPollCallbackList).toHaveLength(0);
    expect(browserFixture.scrollTo.mock.calls).toEqual([[{ top: 0 }]]);
  });
});
