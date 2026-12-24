const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

const NAVIGATION = `
  <div role="navigation">
    <a href="/search?q=cats&udm=2">Images</a>
    <a href="/search?q=cats&tbm=nws">News</a>
  </div>`;
const RESULTS = `
  <div id="search">
    <a id="r1" href="https://one.example/"><h3>One</h3></a>
    <a id="r2" href="https://two.example/"><h3>Two</h3></a>
    <a id="r3" href="https://three.example/"><h3>Three</h3></a>
  </div>`;

function load({ query = 'q=cats', body = NAVIGATION + RESULTS } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${body}</body></html>`, {
    url: `https://www.google.com/search?${query}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  const page = { window, scrolled: [], visited: [], clicked: [] };

  // jsdom has no layout: give everything a size, below the visible part of the window.
  window.Element.prototype.getBoundingClientRect = () => ({
    width: 600, height: 40, top: 5000, bottom: 5040
  });
  window.Element.prototype.scrollIntoView = function () { page.scrolled.push(this.id); };
  window.document.addEventListener('click', (event) => {
    page.clicked.push(event.target.id);
    event.preventDefault();
  });
  window.chrome = { runtime: { onMessage: { addListener: (fn) => { page.message = fn; } } } };
  window.eval(source);
  window.navigateTo = (url) => page.visited.push(url);

  page.$ = (selector) => window.document.querySelector(selector);
  page.selected = () => page.$('.gss-selected-result')?.id;
  page.press = (key, options = {}) => {
    const event = new window.KeyboardEvent('keydown', {
      key, bubbles: true, cancelable: true, ...options
    });
    (window.document.activeElement || window.document.body).dispatchEvent(event);
    return event;
  };
  page.close = () => window.close();
  return page;
}

function withPage(options, run) {
  return async () => {
    const page = load(options);
    try {
      await run(page);
    } finally {
      page.close();
    }
  };
}

test('arrows select results, move focus and open the right one', withPage({}, (page) => {
  page.press('ArrowDown');
  page.press('ArrowDown');
  assert.equal(page.selected(), 'r2');
  assert.equal(page.window.document.activeElement.id, 'r2');
  page.press('Enter');
  assert.deepEqual(page.clicked, ['r2']);
}));

test('Cmd/Ctrl+Enter is left to the browser, which opens the focused link in a tab',
  withPage({}, (page) => {
    page.press('ArrowDown');
    assert.equal(page.press('Enter', { ctrlKey: true }).defaultPrevented, false);
    assert.deepEqual(page.clicked, []);
  }));

test('arrows scroll as usual when there is nothing to select', withPage({}, (page) => {
  page.press('ArrowDown');
  page.press('ArrowDown');
  assert.equal(page.press('ArrowDown').defaultPrevented, true);
  assert.equal(page.press('ArrowDown').defaultPrevented, false, 'past the last result');
  assert.equal(page.selected(), 'r3');
}));

test('arrows scroll as usual on tabs without text results',
  withPage({ body: NAVIGATION + '<div id="search"></div>' }, (page) => {
    assert.equal(page.press('ArrowDown').defaultPrevented, false);
  }));

test('changes on the page keep the selection but do not scroll or take focus',
  withPage({ body: '<input id="box">' + RESULTS }, async (page) => {
    page.press('ArrowDown');
    page.scrolled.length = 0;
    page.$('#box').focus();
    page.$('#search').append(page.window.document.createElement('div'));
    await new Promise((resolve) => setTimeout(resolve, 260));
    assert.equal(page.selected(), 'r1');
    assert.deepEqual(page.scrolled, []);
    assert.equal(page.window.document.activeElement.id, 'box');
  }));

test('Enter on a link reached with Tab opens that link, not the selected result',
  withPage({}, (page) => {
    page.press('ArrowDown');
    page.$('[role="navigation"] a').focus();
    assert.equal(page.press('Enter').defaultPrevented, false);
    assert.deepEqual(page.clicked, []);
  }));

test('switching tab drops the page number', withPage({ query: 'q=cats&start=20&udm=2' }, (page) => {
  for (const key of ['a', 'i', 'v', 'n', 'b', 'w']) page.press(key);
  assert.deepEqual(page.visited.map((url) => new URL(url).search), [
    '?q=cats', '?q=cats&tbm=isch', '?q=cats&tbm=vid', '?q=cats&tbm=nws', '?q=cats&tbm=bks',
    '?q=cats&udm=web'
  ]);
}));

test('Shopping follows the tab on the page when Google shows one', withPage({
  body: '<div role="navigation"><a href="/search?q=cats&udm=28&sa=X">Köp</a></div>'
}, (page) => {
  page.press('s');
  assert.deepEqual(page.visited, ['https://www.google.com/search?q=cats&udm=28&sa=X']);
}));

test('a held letter fires once', withPage({}, (page) => {
  page.press('i');
  page.press('i', { repeat: true });
  assert.equal(page.visited.length, 1);
}));

const PAGES = RESULTS + `
  <a href="/search?q=other&start=20">Other search</a>
  <a href="/search?q=cats&start=0">1</a>
  <a href="/search?q=cats&start=20">3</a>`;

test('side arrows change page, only where Google links to one',
  withPage({ query: 'q=cats&start=10', body: PAGES }, (page) => {
    page.press('ArrowRight');
    page.press('ArrowLeft');
    assert.deepEqual(page.visited, [
      'https://www.google.com/search?q=cats&start=20',
      'https://www.google.com/search?q=cats&start=0'
    ]);
  }));

test('side arrows do nothing without more pages', withPage({}, (page) => {
  assert.equal(page.press('ArrowRight').defaultPrevented, false);
  assert.equal(page.press('ArrowLeft').defaultPrevented, false);
  assert.deepEqual(page.visited, []);
}));

test('nothing fires while typing', withPage({ body: '<input id="box">' + RESULTS }, (page) => {
  page.$('#box').focus();
  page.press('i');
  page.press('ArrowDown');
  assert.deepEqual(page.visited, []);
  assert.equal(page.selected(), undefined);
}));

test('help opens, closes on Escape and gives focus back', withPage({}, (page) => {
  page.press('ArrowDown');
  page.message({ type: 'toggle-help' });
  assert.equal(page.$('#gss-help').hidden, false);
  page.press('Escape');
  assert.equal(page.$('#gss-help').hidden, true);
  assert.equal(page.window.document.activeElement.id, 'r1');
}));
