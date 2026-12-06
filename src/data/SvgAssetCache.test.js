import test from 'node:test';
import assert from 'node:assert/strict';
import { SvgAssetCache } from './SvgAssetCache.js';

test('shared SVG URL is fetched once and concurrent requests share the result', async () => {
  const calls = [];
  let resolve;
  const cache = new SvgAssetCache({
    fetchFn: url => {
      calls.push(url);
      return new Promise(next => { resolve = next; });
    },
    createObjectUrl: () => 'blob:validated-svg',
    validate: content => content.includes('<svg'),
  });
  const first = cache.load('data/col-base-phylopic-v1/images/image.svg');
  const second = cache.load('data/col-base-phylopic-v1/images/image.svg');
  assert.equal(first, second);
  assert.equal(calls.length, 1);
  resolve({
    ok: true,
    status: 200,
    text: async () => '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  });
  assert.equal(await first, 'blob:validated-svg');
  assert.equal(await cache.load('data/col-base-phylopic-v1/images/image.svg'),
    'blob:validated-svg');
  assert.equal(calls.length, 1);
});

test('invalid SVG and failed response are not cached as successful assets', async () => {
  let calls = 0;
  const cache = new SvgAssetCache({
    fetchFn: async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        text: async () => '<html>not svg</html>',
      };
    },
    createObjectUrl: () => 'blob:unexpected',
  });

  test('withdrawal revokes cached object URL and forces future lookup to fail', async () => {
    let revoked = null;
    let calls = 0;
    const cache = new SvgAssetCache({
      fetchFn: async () => {
        calls += 1;
        return {
          ok: true,
          status: 200,
          text: async () => '<svg></svg>',
        };
      },
      createObjectUrl: () => 'blob:withdrawn',
      revokeObjectUrl: url => { revoked = url; },
    });
    assert.equal(await cache.load('data/image.svg'), 'blob:withdrawn');
    cache.withdraw('data/image.svg');
    assert.equal(revoked, 'blob:withdrawn');
    assert.equal(cache.peek('data/image.svg'), null);
    await cache.load('data/image.svg');
    assert.equal(calls, 2);
  });
  await assert.rejects(
    cache.load('data/example.svg'),
    /Invalid SVG payload/
  );
  await assert.rejects(
    cache.load('data/example.svg'),
    /Invalid SVG payload/
  );
  assert.equal(calls, 2);
});

