'use strict';

// What the window is called: the type of the open Onshape tab, then the page's own title, as in
// "Assembly Studio | Gearbox | Frame".
//
// The type comes first so that StreamController can keep a page for each one: a rule such as
// ^Assembly Studio cannot be misled by what a document or a tab is named (docs/streamdeck.md).
// Onshape gives the type in one place only, the icon name of the tab in its tab bar.

// Onshape's icon name -> the type as the title spells it.
const TYPES = new Map([
  ['partstudio', 'Part Studio'],
  ['assembly', 'Assembly Studio'],
  ['variable-studio-element', 'Variable Studio'],
  ['drawing', 'Drawing'],
  ['feature-studio-element', 'Feature Studio'],
  ['material-library-element', 'Material Library'],
]);

// On a switch Onshape sets its title twice, then the address, all within about 10 ms. Waiting
// this long after any of them means the three are always seen together.
const SETTLE = 50;
// The old title stands until the new tab's type is known, so that a deck goes from one page
// straight to the next. Not for longer than this: a document can take seconds to open.
const HOLD = 1000;
const GIVE_UP = 60000;

// Our own place to run the look-up, apart from Onshape's scripts and from the extensions'.
const WORLD = 1000;

const elementIn = url => url.match(/\/documents\/[^/]+\/[wvm]\/[^/]+\/e\/([^/?#]+)/)?.[1] ?? null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Follows one Onshape page and calls `changed(name)` whenever the window needs a new name. */
function follow(contents, changed) {
  let element = null; // the open tab, by the id in the address
  let type = null;
  let holding = false;
  let turn = 0;
  let name = '';
  let settling = null;

  const say = () => {
    if (holding || contents.isDestroyed()) return;
    const next = [type, contents.getTitle()].filter(Boolean).join(' | ');
    if (next !== name) changed(name = next);
  };

  // The type of the tab `id`, as soon as the tab bar lists it. The bar shows one folder of tabs
  // at a time, so it may not while a document opens, or for a tab in another folder.
  const typeOf = async (id, stillWanted) => {
    const code = `[...document.querySelectorAll('.os-tab-bar-tab')].find(t => t.dataset.id === ${JSON.stringify(id)})?.dataset.iconSrc`;
    for (const from = Date.now(); stillWanted() && Date.now() - from < GIVE_UP; await sleep(Date.now() - from < 2000 ? 50 : 500)) {
      const icon = await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]).catch(() => null);
      if (icon) return TYPES.get(icon) ?? null;
    }
    return null;
  };

  const settled = async () => {
    if (contents.isDestroyed()) return;
    const id = elementIn(contents.getURL());
    if (id === element) return say();
    holding = id !== null && element !== null; // from one tab to another
    element = id;
    const mine = ++turn;
    const stillWanted = () => mine === turn && !contents.isDestroyed();

    if (!holding) { type = null; say(); }
    if (id === null) return;
    const release = setTimeout(() => { if (stillWanted()) { holding = false; type = null; say(); } }, HOLD);
    const found = await typeOf(id, stillWanted);
    clearTimeout(release);
    if (!stillWanted()) return;
    holding = false;
    type = found;
    say();
  };

  const look = () => { clearTimeout(settling); settling = setTimeout(settled, SETTLE); };
  for (const event of ['page-title-updated', 'did-navigate', 'did-navigate-in-page']) contents.on(event, look);
  look();
}

module.exports = { follow };
