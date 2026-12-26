import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssetSchema, mergeRevision, type Asset, type Part } from '../src/lib/create/asset';

const body: Part = {
  id: 'body',
  name: 'Body',
  color: '#252525',
  metalness: 0.4,
  roughness: 0.25,
  pivot: [0, 0, 0],
  shapes: [{ geometry: { kind: 'box', size: [2, 1, 1] }, location: [0, 0, 0.5] }],
};

test('supports an assembly with swept geometry, cutouts, and exact text', () => {
  const asset: Asset = {
    parts: [
      {
        ...body,
        shapes: [{ ...body.shapes[0], cutouts: [{ geometry: { kind: 'cylinder', radius: 0.2, depth: 2 } }] }],
      },
      {
        ...body,
        id: 'handle',
        parentId: 'body',
        pivot: [0.5, 0, 1],
        shapes: [
          {
            geometry: {
              kind: 'sweep',
              path: [
                [0.5, 0, 1],
                [0.4, 0, 1.2],
                [0.2, 0, 1.3],
              ],
              radii: [0.05],
            },
          },
        ],
      },
      {
        ...body,
        id: 'wordmark',
        parentId: 'body',
        shapes: [{ geometry: { kind: 'text', text: 'Arc 01', size: 0.2 }, rotation: [Math.PI / 2, 0, 0] }],
      },
    ],
  };
  assert.deepEqual(AssetSchema.parse(asset), asset);
});

test('rejects duplicate IDs, missing parents, and cyclic assemblies', () => {
  assert.equal(AssetSchema.safeParse({ parts: [body, body] }).success, false);
  assert.equal(AssetSchema.safeParse({ parts: [{ ...body, parentId: 'missing' }] }).success, false);
  assert.equal(
    AssetSchema.safeParse({
      parts: [
        { ...body, parentId: 'lid' },
        { ...body, id: 'lid', parentId: 'body' },
      ],
    }).success,
    false,
  );
});

test('rejects invalid topology and non-finite world coordinates', () => {
  const geometries = [
    {
      kind: 'mesh',
      vertices: [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
      faces: [[0, 1, 3]],
    },
    {
      kind: 'loft',
      rings: [
        [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
        ],
        [
          [0, 0, 1],
          [1, 0, 1],
          [1, 1, 1],
          [0, 1, 1],
        ],
      ],
    },
    {
      kind: 'sweep',
      radii: [0.1],
      path: [
        [0, 0, 0],
        [0, 0, 0],
      ],
    },
    {
      kind: 'lathe',
      profile: [
        [0, 0],
        [0, 1],
      ],
    },
  ];
  for (const geometry of geometries) {
    assert.equal(
      AssetSchema.safeParse({ parts: [{ ...body, shapes: [{ geometry }] }] }).success,
      false,
      geometry.kind,
    );
  }
  assert.equal(AssetSchema.safeParse({ parts: [{ ...body, pivot: [0, Infinity, 0] }] }).success, false);
});

test('rejects unreasonable total instance complexity', () => {
  const shape = { ...body.shapes[0], instances: Array.from({ length: 128 }, () => ({})) };
  assert.equal(AssetSchema.safeParse({ parts: [{ ...body, shapes: Array(9).fill(shape) }] }).success, false);
});

test('contour surfaces and partial design changes preserve unrelated parts', () => {
  const a: Asset = { parts: [body, { ...body, id: 'top', parentId: 'body' }] };
  const top: Part = {
    ...body,
    id: 'top',
    parentId: 'body',
    shapes: [
      {
        geometry: {
          kind: 'contour',
          levels: [
            [0, 0.3, 0.2],
            [0.1, 0.25, 0.22, 0, 0.05],
          ],
          exponent: 4,
        },
      },
    ],
  };
  assert.deepEqual(AssetSchema.parse(mergeRevision(a, { parts: [top] })), { parts: [body, top] });
  assert.deepEqual(AssetSchema.parse(mergeRevision(a, { parts: [], removed: ['top'] })), { parts: [body] });
  assert.throws(() => AssetSchema.parse(mergeRevision(a, { parts: [], removed: ['body'] })));
  assert.throws(() => AssetSchema.parse(mergeRevision(a, { parts: [top, top] })));
});
