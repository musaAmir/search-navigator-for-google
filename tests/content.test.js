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

// Adds a result list the way Google does it: all elements are new, even for the same links.
const showResults = (page, html) => { page.$('#search').innerHTML = html; };
const result = (id, href = `https://${id}.example/`) => `<a id="${id}" href="${href}"><h3>${id}</h3></a>`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('nothing fires while typing in a shadow root', withPage({}, (page) => {
  const host = page.window.document.createElement('div');
  page.window.document.body.append(host);
  const box = page.window.document.createElement('input');
  host.attachShadow({ mode: 'open' }).append(box);
  for (const key of ['i', 'ArrowDown']) {
    box.dispatchEvent(new page.window.KeyboardEvent('keydown', {
      key, bubbles: true, cancelable: true, composed: true
    }));
  }
  assert.deepEqual(page.visited, []);
  assert.equal(page.selected(), undefined);
}));

test('keys are left to a modal dialog', withPage({
  body: RESULTS + '<div role="dialog" aria-modal="true"><button id="ok">OK</button></div>'
}, (page) => {
  page.$('#ok').focus();
  page.press('i');
  assert.equal(page.press('ArrowDown').defaultPrevented, false);
  assert.deepEqual(page.visited, []);
}));

test('arrows and Enter work right after Google replaces the results', withPage({}, (page) => {
  page.press('ArrowDown');
  showResults(page, result('new') + RESULTS);
  page.press('ArrowDown');
  assert.equal(page.selected(), 'r2');
  showResults(page, result('new') + RESULTS);
  page.press('Enter');
  assert.deepEqual(page.clicked, ['r2']);
}));

test('Enter opens nothing when the selected result is gone', withPage({}, (page) => {
  page.press('ArrowDown');
  showResults(page, result('new'));
  page.press('Enter');
  assert.deepEqual(page.clicked, []);
}));

test('the selection survives Google rewriting its link to a redirect', withPage({}, async (page) => {
  page.press('ArrowDown');
  page.press('ArrowDown');
  page.$('#r2').href = '/url?sa=t&url=https%3A%2F%2Ftwo.example%2F';
  showResults(page, RESULTS);
  await wait(260);
  assert.equal(page.selected(), 'r2');
}));

test('Enter does not open a result from the previous search', withPage({}, (page) => {
  page.press('ArrowDown');
  page.window.history.pushState(null, '', '/search?q=dogs');
  assert.equal(page.press('Enter').defaultPrevented, true);
  assert.deepEqual(page.clicked, []);
  assert.equal(page.selected(), undefined);
}));

test('a result from the previous search does not keep focus', withPage({}, async (page) => {
  page.press('ArrowDown');
  page.window.history.pushState(null, '', '/search?q=dogs');
  await wait(600);
  assert.notEqual(page.window.document.activeElement.id, 'r1');
}));

test('a new search starts from its first result', withPage({}, (page) => {
  page.press('ArrowDown');
  page.press('ArrowDown');
  page.window.history.pushState(null, '', '/search?q=dogs');
  showResults(page, result('a') + result('b'));
  page.press('ArrowDown');
  assert.equal(page.selected(), 'a');
}));

test('a change of only the hash keeps the selection, and is not carried to another tab',
  withPage({}, async (page) => {
    page.press('ArrowDown');
    page.window.history.pushState(null, '', '#sv=panel');
    await wait(600);
    assert.equal(page.selected(), 'r1');
    page.press('i');
    assert.deepEqual(page.visited, ['https://www.google.com/search?q=cats&tbm=isch']);
  }));

test('new results are found while the page keeps changing', withPage({}, async (page) => {
  const { document } = page.window;
  const timer = setInterval(() => document.body.append(document.createElement('i')), 50);
  page.$('#search').insertAdjacentHTML('beforeend', result('r4'));
  await wait(800);
  clearInterval(timer);
  for (let i = 0; i < 4; i += 1) page.press('ArrowDown');
  assert.equal(page.selected(), 'r4');
}));

test('News results can be selected', withPage({
  query: 'q=cats&tbm=nws',
  body: '<div id="search"><a id="n1" href="https://news.example/"><div role="heading">One</div></a></div>'
}, (page) => {
  page.press('ArrowDown');
  assert.equal(page.selected(), 'n1');
}));

test('results on Google subdomains and past the twentieth can be selected', withPage({
  body: `<div id="search">${result('docs', 'https://developers.google.com/search/docs')}
    ${Array.from({ length: 21 }, (_, i) => result(`x${i + 1}`)).join('')}</div>`
}, (page) => {
  page.press('ArrowDown');
  assert.equal(page.selected(), 'docs');
  for (let i = 0; i < 21; i += 1) page.press('ArrowDown');
  assert.equal(page.selected(), 'x21');
}));

test('closing help leaves focus alone when the user has moved on',
  withPage({ body: '<input id="box">' + RESULTS }, (page) => {
    page.press('ArrowDown');
    page.message({ type: 'toggle-help' });
    page.$('#box').focus();
    page.press('Escape');
    assert.equal(page.$('#gss-help').hidden, true);
    assert.equal(page.window.document.activeElement.id, 'box');
  }));

test('a selection made while results are still loading is kept', withPage({
  body: '<div id="search"></div>'
}, async (page) => {
  showResults(page, RESULTS);
  page.press('ArrowDown');
  await wait(150);
  assert.equal(page.selected(), 'r1');
}));
