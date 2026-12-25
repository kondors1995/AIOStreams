import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// The bundler finds core's sources without an extension or by their built one.
registerHooks({
  resolve: (name, context, next) =>
    next(
      /^@aiostreams\/core\/src\/|^\.\/.*\.js$/.test(name) &&
        !context.parentURL?.includes('/node_modules/')
        ? `${name.replace(/\.js$/, '')}.ts`
        : name,
      context
    ),
});
const { spokenLanguage } = await import('./src/lib/languages.ts');

test("takes a track's name over a tag of another language", () => {
  assert.equal(spokenLanguage('English 5.1 Opus', 'jpn'), 'eng');
  assert.equal(spokenLanguage('english', undefined), 'eng');
});

test('keeps the tag where the name says nothing else', () => {
  assert.equal(spokenLanguage('Japanese Opus 2.0', 'jpn'), 'jpn');
  assert.equal(spokenLanguage('English 5.1', 'en'), 'en');
  assert.equal(spokenLanguage(undefined, 'jpn'), 'jpn');
  assert.equal(spokenLanguage('Surround 5.1', 'jpn'), 'jpn');
  assert.equal(spokenLanguage('Commentary in English', 'jpn'), 'jpn');
  // Another region of the tag's language.
  assert.equal(spokenLanguage('Latino', 'spa'), 'spa');
  assert.equal(spokenLanguage('Portuguese (Brazil)', 'por'), 'por');
});
