'use strict';
// Runs on a stand-in for Google's results page. Whether Google still uses the same addresses and
// page structure has to be checked on the live site.
const assert = require('node:assert/strict');
const { afterEach, beforeEach, test } = require('node:test');
const { focusWindow, openBrowser, sleep, until, xdotool } = require('./harness');

function resultsPage(url) {
  const q = url.searchParams.get('q');
  const start = Number(url.searchParams.get('start')) || 0;
  const results = Array.from({ length: 10 }, (_, i) =>
    `<div style="height: 140px"><a href="https://result${start + i + 1}.test/"><h3 style="margin: 0; width: 300px">Result ${start + i + 1}</h3></a></div>`
  ).join('');
  const shopping = q === 'shop' ? '<a href="/search?q=shop&udm=28&from=tab">Shopping</a>' : '';
  const pages = [0, 10, 20].map((n) => `<a href="/search?q=${q}&start=${n}">${n / 10 + 1}</a>`).join(' ');
  return `<title>${q}</title><textarea id="box"></textarea>
    <div role="navigation"><a href="/search?q=${q}&udm=2">Images</a>${shopping}</div>
    <div id="search">${results}</div><div id="pages">${pages}</div>`;
}

let context;
let page;
let worker;

beforeEach(async () => {
  ({ context, page, worker } = await openBrowser((url) =>
    url.hostname === 'www.google.com' && url.pathname === '/search'
      ? resultsPage(url)
      : `<title>${url.host}</title>`
  ));
});
afterEach(() => context?.close());

async function search(query) {
  await page.goto(`https://www.google.com/search?${query}`);
  await sleep(300);
}
const selected = () =>
  page.evaluate(() => document.querySelector('.gss-selected-result')?.textContent ?? null);
const wentTo = (check) => page.waitForURL(check, { timeout: 5000 });

test('the arrow keys pick a result, scroll to it, and Enter opens it', async () => {
  await search('q=cats');
  for (let i = 0; i < 8; i += 1) await page.keyboard.press('ArrowDown');
  assert.equal(await selected(), 'Result 8');
  await until(
    () => page.evaluate(() => {
      const { top, bottom } = document.querySelector('.gss-selected-result').getBoundingClientRect();
      return top > 0 && bottom < window.innerHeight;
    }),
    'the selected result to be in view'
  );
  await page.keyboard.press('ArrowUp');
  assert.equal(await selected(), 'Result 7');
  await page.keyboard.press('Enter');
  await wentTo('https://result7.test/');
});

test('Ctrl+Enter opens the selected result in a new tab', async () => {
  await search('q=cats');
  await page.keyboard.press('ArrowDown');
  const [opened] = await Promise.all([
    context.waitForEvent('page', { timeout: 5000 }),
    page.keyboard.press('Control+Enter')
  ]);
  await opened.waitForURL('https://result1.test/');
  assert.match(page.url(), /q=cats/);
});

test('the side arrows change page', async () => {
  await search('q=cats');
  await page.keyboard.press('ArrowRight');
  await wentTo(/start=10/);
  await sleep(300);
  await page.keyboard.press('ArrowLeft');
  await wentTo(/start=0/);
});

test('S follows the Shopping tab when there is one', async () => {
  await search('q=shop');
  await page.keyboard.press('s');
  await wentTo(/from=tab/);
});

test('S without a Shopping tab, and other tabs, start from page one', async () => {
  await search('q=cats&start=20');
  await page.keyboard.press('s');
  await wentTo((url) => url.searchParams.get('udm') === '28' && !url.searchParams.has('start'));
  await search('q=cats&start=20');
  await page.keyboard.press('i');
  await wentTo((url) => url.searchParams.get('tbm') === 'isch' && !url.searchParams.has('start'));
});

test('F opens Google Finance', async () => {
  await search('q=cats');
  await page.keyboard.press('f');
  await wentTo('https://www.google.com/finance');
});

test('typing in the search box is left alone', async () => {
  await search('q=cats');
  await page.focus('#box');
  await page.keyboard.type('sip');
  await sleep(300);
  assert.equal(await page.inputValue('#box'), 'sip');
  assert.match(page.url(), /search\?q=cats$/);
});

test('changes on the page do not scroll it or move the focus', async () => {
  await search('q=cats');
  await page.keyboard.press('ArrowDown');
  await page.evaluate(() => {
    document.getElementById('box').focus({ preventScroll: true });
    window.scrollTo(0, 500);
    document.getElementById('search').append(document.createElement('p'));
  });
  await sleep(600);
  assert.equal(await page.evaluate(() => window.scrollY), 500);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'box');
  assert.equal(await selected(), 'Result 1');
});

test('Chrome gives the help shortcut its keys', async () => {
  const commands = await worker.evaluate(() => chrome.commands.getAll());
  assert.notEqual(commands.find((c) => c.name === '_execute_action').shortcut, '');
});

test('the help shortcut opens the help, and Escape closes it', async () => {
  await search('q=cats');
  const [command] = await worker.evaluate(() => chrome.commands.getAll());
  await focusWindow(page);
  xdotool('key', command.shortcut.toLowerCase() || 'ctrl+shift+g');
  await until(() => page.isVisible('#gss-help'), 'the help panel');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#gss-help'), false);
});
