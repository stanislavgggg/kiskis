import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { ConsentText } from './consent-text';

describe('ConsentText', () => {
  it('рендерит ссылку «Terms & Rules» на /rules', () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <ConsentText />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('I am 18+ and agree to the');
    expect(html).toMatch(/<a [^>]*href="\/rules"[^>]*>Terms &amp; Rules<\/a>/);
  });
});
