import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { serializeJsonLd } from './json-ld';

describe('serializeJsonLd', () => {
  const title =
    "</script><img src=x onerror=document.title='XSS'>&amp;";

  const data = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: [{ '@type': 'ListItem', position: 1, name: title }],
  };

  it('does not emit characters that can close the script element', () => {
    const out = serializeJsonLd(data);

    assert.ok(!out.includes('<'));
    assert.ok(!out.includes('>'));
    assert.ok(!out.includes('&'));
    assert.ok(!/<\/script/i.test(out));
  });

  it('stays valid JSON that round-trips to the original values', () => {
    assert.deepEqual(JSON.parse(serializeJsonLd(data)), data);
  });
});
